
import express from "express";
import AttendanceRoster from "../models/AttendanceRoster.js";
import User from "../models/User.js";
import { protect, allowRoles } from "../middlewares/auth.js";

const router = express.Router();

// GET roster entries by date or date range
router.get("/", protect, allowRoles("ADMIN"), async (req, res) => {
  try {
    const { date, from, to } = req.query;

    const filter = {};

    if (date) {
      filter.attendance_date = date;
    } else if (from && to) {
      filter.attendance_date = { $gte: from, $lte: to };
    } else {
      return res.status(400).json({
        message: "Provide date or both from and to",
      });
    }

    const roster = await AttendanceRoster.find(filter)
      .populate("user_ref", "userId role")
      .populate("created_by", "userId")
      .sort({ attendance_date: 1, planned_start_time: 1 });

    res.json(roster);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// CREATE roster entry
router.post("/", protect, allowRoles("ADMIN"), async (req, res) => {
  try {
    const {
      user_ref,
      attendance_date,
      shift_name,
      planned_start_time,
      planned_end_time,
      notes,
    } = req.body;

    if (
      !user_ref ||
      !attendance_date ||
      !shift_name ||
      !planned_start_time ||
      !planned_end_time
    ) {
      return res.status(400).json({
        message: "All required roster fields must be provided",
      });
    }

    const user = await User.findById(user_ref);

    if (!user || !["EMPLOYEE", "DOCTOR"].includes(user.role)) {
      return res.status(400).json({
        message: "Select a valid employee or doctor login user",
      });
    }

    const roster = await AttendanceRoster.create({
      user_ref,
      attendance_date,
      shift_name,
      planned_start_time,
      planned_end_time,
      notes,
      created_by: req.user._id,
      updated_by: req.user._id,
    });

    res.status(201).json({
      message: "Roster entry created",
      roster,
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({
        message: "A roster entry already exists for this user and date",
      });
    }

    res.status(500).json({ message: error.message });
  }
});

// UPDATE roster entry
router.put("/:id", protect, allowRoles("ADMIN"), async (req, res) => {
  try {
    const {
      shift_name,
      planned_start_time,
      planned_end_time,
      notes,
      status,
    } = req.body;

    const updates = {};

    if (shift_name !== undefined) updates.shift_name = shift_name;
    if (planned_start_time !== undefined)
      updates.planned_start_time = planned_start_time;
    if (planned_end_time !== undefined)
      updates.planned_end_time = planned_end_time;
    if (notes !== undefined) updates.notes = notes;

    if (status !== undefined) {
      if (!["PLANNED", "CANCELLED"].includes(status)) {
        return res.status(400).json({ message: "Invalid roster status" });
      }
      updates.status = status;
    }

    updates.updated_by = req.user._id;

    const roster = await AttendanceRoster.findByIdAndUpdate(
      req.params.id,
      updates,
      { new: true, runValidators: true }
    );

    if (!roster) {
      return res.status(404).json({ message: "Roster entry not found" });
    }

    res.json({
      message: "Roster entry updated",
      roster,
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

export default router;
