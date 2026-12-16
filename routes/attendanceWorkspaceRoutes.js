import express from "express";
import mongoose from "mongoose";
import XLSX from "xlsx";
import AttendanceMonth from "../models/AttendanceMonth.js";
import AttendanceMonthlyRecord from "../models/AttendanceMonthlyRecord.js";
import AttendanceAuditLog from "../models/AttendanceAuditLog.js";
import User from "../models/User.js";
import { protect, allowRoles } from "../middlewares/auth.js";
import {
  ATTENDANCE_CODES,
  ROSTER_CODES,
  getDatesInMonth,
  getMonthDays,
  summarizeAttendance,
} from "../utils/attendancePolicy.js";

const router = express.Router();
const adminOnly = [protect, allowRoles("ADMIN")];
const staffRoles = [protect, allowRoles("EMPLOYEE", "DOCTOR")];
const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/;
const rosterCodeSet = new Set(ROSTER_CODES.map(({ code }) => code));
const attendanceCodeSet = new Set(ATTENDANCE_CODES.map(({ code }) => code));

function validMonth(month) {
  return typeof month === "string" && monthPattern.test(month);
}

function attendanceProfile(user) {
  const worker = user.worker_ref && typeof user.worker_ref === "object" ? user.worker_ref : null;
  return {
    _id: user._id,
    employee_code: worker?.employee_id || user.userId,
    name: user.attendance_name || worker?.name || user.userId,
    designation: user.attendance_designation || worker?.designation || user.role,
    category: user.attendance_category || user.role,
    monthly_rate: user.attendance_monthly_rate || 0,
    active: user.active !== false,
    role: user.role,
  };
}

function normalizeCode(value, codes, label) {
  const code = String(value || "").trim().toUpperCase();
  if (code && !codes.has(code)) {
    throw new Error(`Unknown ${label} code: ${code}`);
  }
  return code;
}

async function getMonthlyRows(month) {
  const [users, records] = await Promise.all([
    User.find({ role: { $in: ["EMPLOYEE", "DOCTOR"] }, active: { $ne: false } }).select("-password").populate("worker_ref", "employee_id name designation").sort({ userId: 1 }).lean(),
    AttendanceMonthlyRecord.find({ month }).sort({ employee_code: 1 }).lean(),
  ]);
  const recordsByStaff = new Map(records.map((record) => [String(record.staff_ref), record]));
  const activeIds = new Set(users.map((user) => String(user._id)));
  const rows = users.map((user) => recordsByStaff.get(String(user._id)) || {
    month,
    staff_ref: user._id,
    employee_code: user.userId,
    name: user.attendance_name || user.userId,
    designation: user.attendance_designation || user.role,
    category: user.attendance_category || user.role,
    monthly_rate: user.attendance_monthly_rate || 0,
    days: [],
  });
  for (const record of records) {
    if (!activeIds.has(String(record.staff_ref))) rows.push(record);
  }
  return rows.sort((a, b) => a.employee_code.localeCompare(b.employee_code));
}

function toExportRows(records, mode, dates, paidDayWeights) {
  const headers = ["Employee ID", "Name", "Designation", "Category"];
  const dateLabels = dates.map((date) => date.slice(-2));
  const summaryHeaders = mode === "roster"
    ? []
    : ["Present", "Weekly Off", "Holiday", "Absent", "Leave", "Comp Off", "Paid Days", "Monthly Rate", "Quantity", "Amount"];

  return [
    [...headers, ...dateLabels, ...summaryHeaders],
    ...records.map((record, index) => {
      const dayValues = dates.map((date) => {
        const day = record.days?.find((item) => item.date === date);
        return mode === "roster" ? day?.roster_code || "" : day?.attendance_code || "";
      });
      const base = [record.employee_code || `E${index + 1}`, record.name, record.designation, record.category, ...dayValues];
      if (mode === "roster") return base;
      const summary = summarizeAttendance(record, record.month, paidDayWeights);
      return [...base, summary.counts.P, summary.counts.W, summary.counts.PH, summary.counts.A, summary.counts.L, summary.counts.CO, summary.paid_days, summary.monthly_rate, summary.quantity, summary.amount];
    }),
  ];
}

async function writeAuditLogs(entries) {
  if (!entries.length) return;
  try {
    await AttendanceAuditLog.insertMany(entries, { ordered: false });
  } catch (error) {
    console.error("Attendance audit write error:", error.message);
  }
}

router.get("/staff", ...adminOnly, async (req, res) => {
  try {
    const users = await User.find({ role: { $in: ["EMPLOYEE", "DOCTOR"] } }).select("-password").populate("worker_ref", "employee_id name designation").sort({ active: -1, userId: 1 }).lean();
    res.json(users.map((user) => ({
      _id: user._id,
      employee_code: attendanceProfile(user).employee_code,
      name: attendanceProfile(user).name,
      designation: attendanceProfile(user).designation,
      category: user.attendance_category || user.role,
      monthly_rate: user.attendance_monthly_rate || 0,
      active: user.active,
      role: user.role,
      worker_ref: user.worker_ref || null,
    })));
  } catch (error) {
    res.status(500).json({ message: "Failed to load attendance staff" });
  }
});

router.put("/staff/:id", ...adminOnly, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: "Invalid staff ID" });
    const { attendance_name, attendance_designation, attendance_category, attendance_monthly_rate } = req.body;
    const monthlyRate = Number(attendance_monthly_rate || 0);
    if (!Number.isFinite(monthlyRate) || monthlyRate < 0) return res.status(400).json({ message: "Monthly rate must be zero or greater" });
    const user = await User.findOneAndUpdate(
      { _id: req.params.id, role: { $in: ["EMPLOYEE", "DOCTOR"] } },
      { $set: { attendance_name: String(attendance_name || "").trim(), attendance_designation: String(attendance_designation || "").trim(), attendance_category: String(attendance_category || "").trim(), attendance_monthly_rate: monthlyRate } },
      { new: true, runValidators: true },
    ).select("-password");
    if (!user) return res.status(404).json({ message: "Staff login not found" });
    res.json({ message: "Attendance profile updated", user });
  } catch (error) {
    res.status(400).json({ message: error.message || "Failed to update staff member" });
  }
});

router.post("/staff/import", ...adminOnly, async (req, res) => {
  try {
    const { rows } = req.body;
    if (!Array.isArray(rows) || rows.length === 0 || rows.length > 2000) {
      return res.status(400).json({ message: "Upload between 1 and 2,000 staff rows" });
    }
    const seen = new Set();
    const cleanedRows = [];
    for (const row of rows) {
      const employeeCode = String(row.employee_code || "").trim().toUpperCase();
      if (!employeeCode) throw new Error("Every row needs an Employee ID");
      if (seen.has(employeeCode)) throw new Error(`Duplicate Employee ID in upload: ${employeeCode}`);
      seen.add(employeeCode);
      const values = {
        attendance_name: String(row.name || "").trim(),
        attendance_designation: String(row.designation || "").trim(),
        attendance_category: String(row.category || "").trim(),
        attendance_monthly_rate: Number(row.monthly_rate || 0),
      };
      if (!Number.isFinite(values.attendance_monthly_rate) || values.attendance_monthly_rate < 0) throw new Error(`Invalid monthly rate for ${employeeCode}`);
      cleanedRows.push({ employeeCode, values });
    }
    const users = await User.find({ role: { $in: ["EMPLOYEE", "DOCTOR"] } }).select("_id userId worker_ref").populate("worker_ref", "employee_id").lean();
    const userByCode = new Map();
    for (const user of users) {
      userByCode.set(user.userId.toUpperCase(), user);
      if (user.worker_ref?.employee_id) userByCode.set(String(user.worker_ref.employee_id).trim().toUpperCase(), user);
    }
    const operations = cleanedRows.filter(({ employeeCode }) => userByCode.has(employeeCode)).map(({ employeeCode, values }) => ({
      updateOne: { filter: { _id: userByCode.get(employeeCode)._id }, update: { $set: values } },
    }));
    if (operations.length) await User.bulkWrite(operations, { ordered: true });
    res.json({ message: "Staff details matched to existing user accounts", matched: operations.length, unmatched: cleanedRows.length - operations.length });
  } catch (error) {
    res.status(400).json({ message: error.message || "Failed to import staff" });
  }
});

router.get("/monthly", ...adminOnly, async (req, res) => {
  try {
    const { month } = req.query;
    if (!validMonth(month)) return res.status(400).json({ message: "Provide month in YYYY-MM format" });
    const [period, activeUsers, savedRecords] = await Promise.all([
      AttendanceMonth.findOne({ month }).lean(),
      User.find({ role: { $in: ["EMPLOYEE", "DOCTOR"] }, active: { $ne: false } }).select("-password").populate("worker_ref", "employee_id name designation").sort({ userId: 1 }).lean(),
      AttendanceMonthlyRecord.find({ month }).lean(),
    ]);
    const recordByStaff = new Map(savedRecords.map((record) => [String(record.staff_ref), record]));
    const staffById = new Map(activeUsers.map((user) => [String(user._id), user]));
    const rows = activeUsers.map((user) => {
      const record = recordByStaff.get(String(user._id));
      const profile = attendanceProfile(user);
      return {
        staff_id: user._id,
        employee_code: profile.employee_code,
        name: profile.name,
        designation: profile.designation,
        category: profile.category,
        monthly_rate: record?.monthly_rate ?? profile.monthly_rate,
        days: record?.days || [],
      };
    });
    for (const record of savedRecords) {
      if (staffById.has(String(record.staff_ref))) continue;
      rows.push({
        staff_id: record.staff_ref,
        employee_code: record.employee_code,
        name: record.name,
        designation: record.designation,
        category: record.category,
        monthly_rate: record.monthly_rate,
        days: record.days || [],
        inactive: true,
      });
    }
    rows.sort((a, b) => a.employee_code.localeCompare(b.employee_code));
    res.json({ month, period: period || { month, status: "OPEN", paid_day_weights: Object.fromEntries(ATTENDANCE_CODES.map(({ code, paidDayWeight }) => [code, paidDayWeight])) }, dates: getDatesInMonth(month), roster_codes: ROSTER_CODES, attendance_codes: ATTENDANCE_CODES, rows });
  } catch (error) {
    res.status(500).json({ message: "Failed to load monthly attendance" });
  }
});

router.put("/monthly/:month/rows", ...adminOnly, async (req, res) => {
  try {
    const { month } = req.params;
    const { rows } = req.body;
    if (!validMonth(month)) return res.status(400).json({ message: "Month must be in YYYY-MM format" });
    if (!Array.isArray(rows) || rows.length > 2000) return res.status(400).json({ message: "Rows must be an array of up to 2,000 staff records" });
    const period = await AttendanceMonth.findOne({ month }).lean();
    if (period?.status === "LOCKED") return res.status(409).json({ message: "This month is locked. Unlock it before making changes." });
    const staffIds = rows.map((row) => row.staff_id).filter((id) => mongoose.isValidObjectId(id));
    if (staffIds.length !== rows.length) return res.status(400).json({ message: "One or more staff IDs are invalid" });
    if (new Set(staffIds.map(String)).size !== staffIds.length) return res.status(400).json({ message: "A staff row is duplicated in this save" });
    const staffList = await User.find({ _id: { $in: staffIds }, role: { $in: ["EMPLOYEE", "DOCTOR"] } }).select("-password").populate("worker_ref", "employee_id name designation").lean();
    const staffById = new Map(staffList.map((staff) => [String(staff._id), staff]));
    const oldRecords = await AttendanceMonthlyRecord.find({ month, staff_ref: { $in: staffIds } }).lean();
    const oldByStaff = new Map(oldRecords.map((record) => [String(record.staff_ref), record]));
    const allDates = new Set(getDatesInMonth(month));
    const auditEntries = [];
    const operations = rows.map((row) => {
      const staff = staffById.get(String(row.staff_id));
      if (!staff) throw new Error("A staff member in this month no longer exists");
      const profile = attendanceProfile(staff);
      if (!Array.isArray(row.days)) throw new Error(`Daily values are missing for ${profile.employee_code}`);
      const days = row.days.map((day) => {
        if (!allDates.has(day.date)) throw new Error(`Invalid date in ${profile.employee_code}'s row`);
        return {
          date: day.date,
          roster_code: normalizeCode(day.roster_code, rosterCodeSet, "roster"),
          attendance_code: normalizeCode(day.attendance_code, attendanceCodeSet, "attendance"),
          note: String(day.note || "").trim().slice(0, 300),
        };
      });
      const previous = oldByStaff.get(String(staff._id));
      const rate = row.monthly_rate === undefined ? (previous?.monthly_rate ?? profile.monthly_rate) : Number(row.monthly_rate);
      if (!Number.isFinite(rate) || rate < 0) throw new Error(`Invalid monthly rate for ${profile.employee_code}`);
      const previousDays = new Map((previous?.days || []).map((day) => [day.date, day]));
      for (const day of days) {
        const oldDay = previousDays.get(day.date) || {};
        for (const field of ["roster_code", "attendance_code", "note"]) {
          const before = oldDay[field] || "";
          const after = day[field] || "";
          if (before !== after) auditEntries.push({ month, staff_ref: staff._id, employee_code: profile.employee_code, staff_name: profile.name, date: day.date, field, before_value: before, after_value: after, changed_by: req.user._id });
        }
      }
      if (previous && Number(previous.monthly_rate || 0) !== rate) auditEntries.push({ month, staff_ref: staff._id, employee_code: profile.employee_code, staff_name: profile.name, field: "monthly_rate", before_value: previous.monthly_rate || 0, after_value: rate, changed_by: req.user._id });
      return {
        updateOne: {
          filter: { month, staff_ref: staff._id },
          update: {
            $set: { employee_code: profile.employee_code, name: profile.name, designation: profile.designation, category: profile.category, monthly_rate: rate, days, updated_by: req.user._id },
            $setOnInsert: { month, staff_ref: staff._id, created_by: req.user._id },
          },
          upsert: true,
        },
      };
    });
    if (operations.length) await AttendanceMonthlyRecord.bulkWrite(operations, { ordered: true });
    await writeAuditLogs(auditEntries);
    await AttendanceMonth.findOneAndUpdate(
      { month },
      { $set: { updated_by: req.user._id }, $setOnInsert: { month, created_by: req.user._id, status: "OPEN" } },
      { upsert: true, new: true, runValidators: true },
    );
    res.json({ message: "Monthly attendance saved", saved_rows: rows.length });
  } catch (error) {
    res.status(400).json({ message: error.message || "Failed to save monthly attendance" });
  }
});

router.post("/monthly/:month/import", ...adminOnly, async (req, res) => {
  try {
    const { month } = req.params;
    const { mode, rows, replace_all: replaceAll = false } = req.body;
    if (!validMonth(month)) return res.status(400).json({ message: "Month must be in YYYY-MM format" });
    if (!["roster", "attendance"].includes(mode)) return res.status(400).json({ message: "Mode must be roster or attendance" });
    if (!Array.isArray(rows) || rows.length === 0 || rows.length > 2000) return res.status(400).json({ message: "Import must contain between 1 and 2,000 matched staff rows" });
    const period = await AttendanceMonth.findOne({ month }).lean();
    if (period?.status === "LOCKED") return res.status(409).json({ message: "Unlock the month before importing attendance" });
    const staffIds = rows.map((row) => row.staff_id).filter((id) => mongoose.isValidObjectId(id));
    if (staffIds.length !== rows.length) return res.status(400).json({ message: "Import contains an invalid staff ID" });
    if (new Set(staffIds.map(String)).size !== staffIds.length) return res.status(400).json({ message: "Import contains duplicate staff rows" });
    const [staffList, existing] = await Promise.all([
      User.find({ _id: { $in: staffIds }, role: { $in: ["EMPLOYEE", "DOCTOR"] } }).select("-password").populate("worker_ref", "employee_id name designation").lean(),
      AttendanceMonthlyRecord.find({ month, staff_ref: { $in: staffIds } }).lean(),
    ]);
    const staffById = new Map(staffList.map((staff) => [String(staff._id), staff]));
    const recordById = new Map(existing.map((record) => [String(record.staff_ref), record]));
    const dateList = getDatesInMonth(month);
    const auditEntries = [];
    const operations = rows.map((row) => {
      const staff = staffById.get(String(row.staff_id));
      if (!staff) throw new Error("An imported staff member does not exist");
      const profile = attendanceProfile(staff);
      if (!Array.isArray(row.days) || row.days.length !== dateList.length) throw new Error(`Import must contain ${dateList.length} daily values for ${profile.employee_code}`);
      const prior = recordById.get(String(staff._id));
      const rate = row.monthly_rate === undefined ? (prior?.monthly_rate ?? profile.monthly_rate) : Number(row.monthly_rate);
      if (!Number.isFinite(rate) || rate < 0) throw new Error(`Invalid monthly rate for ${profile.employee_code}`);
      const daysByDate = new Map((prior?.days || []).map((day) => [day.date, { ...day }]));
      for (const [index, rawCode] of row.days.entries()) {
        const code = String(rawCode || "").trim().toUpperCase();
        if (!code) {
          if (mode === "roster" && replaceAll) {
            const date = dateList[index];
            const day = daysByDate.get(date) || { date, roster_code: "", attendance_code: "", note: "" };
            if (day.roster_code) auditEntries.push({ month, staff_ref: staff._id, employee_code: profile.employee_code, staff_name: profile.name, date, field: "roster_code", before_value: day.roster_code, after_value: "", changed_by: req.user._id });
            day.roster_code = "";
            daysByDate.set(date, day);
          }
          continue;
        }
        const valid = mode === "roster" ? rosterCodeSet.has(code) : attendanceCodeSet.has(code);
        if (!valid) throw new Error(`Unknown ${mode} code '${code}' for ${profile.employee_code}, day ${index + 1}`);
        const date = dateList[index];
        const day = daysByDate.get(date) || { date, roster_code: "", attendance_code: "", note: "" };
        const field = mode === "roster" ? "roster_code" : "attendance_code";
        if (day[field] !== code) auditEntries.push({ month, staff_ref: staff._id, employee_code: profile.employee_code, staff_name: profile.name, date, field, before_value: day[field] || "", after_value: code, changed_by: req.user._id });
        if (mode === "roster") day.roster_code = code;
        else day.attendance_code = code;
        daysByDate.set(date, day);
      }
      if (prior && Number(prior.monthly_rate || 0) !== rate) auditEntries.push({ month, staff_ref: staff._id, employee_code: profile.employee_code, staff_name: profile.name, field: "monthly_rate", before_value: prior.monthly_rate || 0, after_value: rate, changed_by: req.user._id });
      const days = dateList.map((date) => daysByDate.get(date) || { date, roster_code: "", attendance_code: "", note: "" });
      return {
        updateOne: {
          filter: { month, staff_ref: staff._id },
          update: {
            $set: { employee_code: profile.employee_code, name: profile.name, designation: profile.designation, category: profile.category, monthly_rate: rate, days, updated_by: req.user._id },
            $setOnInsert: { month, staff_ref: staff._id, created_by: req.user._id },
          },
          upsert: true,
        },
      };
    });
    await AttendanceMonthlyRecord.bulkWrite(operations, { ordered: true });
    await writeAuditLogs(auditEntries);
    await AttendanceMonth.findOneAndUpdate({ month }, { $set: { updated_by: req.user._id }, $setOnInsert: { month, created_by: req.user._id } }, { upsert: true, runValidators: true });
    res.json({ message: mode === "roster" ? "Roster imported" : "Attendance imported", matched_rows: rows.length, mode });
  } catch (error) {
    res.status(400).json({ message: error.message || "Monthly import failed" });
  }
});

router.patch("/monthly/:month/lock", ...adminOnly, async (req, res) => {
  try {
    const { month } = req.params;
    if (!validMonth(month)) return res.status(400).json({ message: "Month must be in YYYY-MM format" });
    const locked = req.body.locked !== false;
    const previous = await AttendanceMonth.findOne({ month }).lean();
    const period = await AttendanceMonth.findOneAndUpdate(
      { month },
      { $set: { status: locked ? "LOCKED" : "OPEN", locked_at: locked ? new Date() : null, locked_by: locked ? req.user._id : null, updated_by: req.user._id }, $setOnInsert: { created_by: req.user._id } },
      { upsert: true, new: true, runValidators: true },
    );
    if ((previous?.status || "OPEN") !== period.status) await writeAuditLogs([{ month, field: "period_status", before_value: previous?.status || "OPEN", after_value: period.status, changed_by: req.user._id }]);
    res.json({ message: locked ? "Month locked" : "Month unlocked", period });
  } catch (error) {
    res.status(500).json({ message: "Failed to update month status" });
  }
});

router.patch("/monthly/:month/policy", ...adminOnly, async (req, res) => {
  try {
    const { month } = req.params;
    const weights = req.body.paid_day_weights;
    if (!validMonth(month)) return res.status(400).json({ message: "Month must be in YYYY-MM format" });
    if (!weights || typeof weights !== "object") return res.status(400).json({ message: "Paid-day weights are required" });
    const normalized = {};
    for (const { code, paidDayWeight } of ATTENDANCE_CODES) {
      const value = weights[code] === undefined ? paidDayWeight : Number(weights[code]);
      if (!Number.isFinite(value) || value < 0 || value > 1) return res.status(400).json({ message: `Weight for ${code} must be between 0 and 1` });
      normalized[code] = value;
    }
    const existing = await AttendanceMonth.findOne({ month }).lean();
    if (existing?.status === "LOCKED") return res.status(409).json({ message: "Unlock the month before changing its paid-day policy" });
    const period = await AttendanceMonth.findOneAndUpdate(
      { month },
      { $set: { paid_day_weights: normalized, updated_by: req.user._id }, $setOnInsert: { month, created_by: req.user._id, status: "OPEN" } },
      { upsert: true, new: true, runValidators: true },
    );
    if (JSON.stringify(existing?.paid_day_weights || {}) !== JSON.stringify(normalized)) await writeAuditLogs([{ month, field: "paid_day_weights", before_value: existing?.paid_day_weights || {}, after_value: normalized, changed_by: req.user._id }]);
    res.json({ message: "Paid-day policy saved", period });
  } catch (error) {
    res.status(500).json({ message: "Could not save paid-day policy" });
  }
});

router.get("/monthly/:month/audit", ...adminOnly, async (req, res) => {
  try {
    const { month } = req.params;
    if (!validMonth(month)) return res.status(400).json({ message: "Month must be in YYYY-MM format" });
    const logs = await AttendanceAuditLog.find({ month })
      .populate("changed_by", "userId")
      .sort({ createdAt: -1 })
      .limit(500)
      .lean();
    res.json({ month, count: logs.length, limited: logs.length === 500, logs });
  } catch (error) {
    res.status(500).json({ message: "Could not load attendance change history" });
  }
});

router.get("/monthly/:month/report", ...adminOnly, async (req, res) => {
  try {
    const { month } = req.params;
    if (!validMonth(month)) return res.status(400).json({ message: "Month must be in YYYY-MM format" });
    const [records, period] = await Promise.all([
      getMonthlyRows(month),
      AttendanceMonth.findOne({ month }).lean(),
    ]);
    const rows = records.map((record) => ({ ...record, summary: summarizeAttendance(record, month, period?.paid_day_weights) }));
    const totals = rows.reduce((acc, row) => {
      acc.staff_count += 1;
      for (const code of Object.keys(row.summary.counts)) acc.counts[code] += row.summary.counts[code];
      acc.paid_days += row.summary.paid_days;
      acc.amount += row.summary.amount;
      return acc;
    }, { staff_count: 0, counts: Object.fromEntries(ATTENDANCE_CODES.map(({ code }) => [code, 0])), paid_days: 0, amount: 0 });
    res.json({ month, calendar_days: getMonthDays(month), totals, rows });
  } catch (error) {
    res.status(500).json({ message: "Failed to create attendance report" });
  }
});

router.get("/monthly/:month/export", ...adminOnly, async (req, res) => {
  try {
    const { month } = req.params;
    if (!validMonth(month)) return res.status(400).json({ message: "Month must be in YYYY-MM format" });
    const [records, period] = await Promise.all([
      getMonthlyRows(month),
      AttendanceMonth.findOne({ month }).lean(),
    ]);
    const dates = getDatesInMonth(month);
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(toExportRows(records, "roster", dates, period?.paid_day_weights)), "Roster");
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(toExportRows(records, "attendance", dates, period?.paid_day_weights)), "Attendance");
    const summaryRows = [["Employee ID", "Name", "Designation", "Category", "Present", "Weekly Off", "Holiday", "Absent", "Leave", "Comp Off", "Paid Days", "Monthly Rate", "Quantity", "Amount"]];
    for (const record of records) {
      const summary = summarizeAttendance(record, month, period?.paid_day_weights);
      summaryRows.push([record.employee_code, record.name, record.designation, record.category, summary.counts.P, summary.counts.W, summary.counts.PH, summary.counts.A, summary.counts.L, summary.counts.CO, summary.paid_days, summary.monthly_rate, summary.quantity, summary.amount]);
    }
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(summaryRows), "Summary");
    const buffer = XLSX.write(book, { type: "buffer", bookType: "xlsx" });
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename=attendance-${month}.xlsx`);
    res.send(buffer);
  } catch (error) {
    res.status(500).json({ message: "Failed to export attendance report" });
  }
});

router.get("/my-monthly", ...staffRoles, async (req, res) => {
  try {
    const { month } = req.query;
    if (!validMonth(month)) return res.status(400).json({ message: "Provide month in YYYY-MM format" });
    const user = await User.findOne({ _id: req.user._id, role: { $in: ["EMPLOYEE", "DOCTOR"] }, active: { $ne: false } }).select("-password").populate("worker_ref", "employee_id name designation").lean();
    if (!user) return res.status(404).json({ message: "Your staff login is not active" });
    const profile = attendanceProfile(user);
    const [record, period] = await Promise.all([
      AttendanceMonthlyRecord.findOne({ month, staff_ref: user._id }).lean(),
      AttendanceMonth.findOne({ month }).lean(),
    ]);
    res.json({ month, staff: { employee_code: profile.employee_code, name: profile.name, designation: profile.designation }, days: record?.days || [], summary: record ? summarizeAttendance(record, month, period?.paid_day_weights) : null });
  } catch (error) {
    res.status(500).json({ message: "Failed to load your monthly attendance" });
  }
});

export default router;
