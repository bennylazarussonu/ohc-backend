import express from "express";
import crypto from "crypto";
import User from "../models/User.js";
import AttendanceSession from "../models/AttendanceSession.js";
import AttendanceRoster from "../models/AttendanceRoster.js";
import { protect, allowRoles } from "../middlewares/auth.js";
import jwt from "jsonwebtoken";

const router = express.Router();

function getAttendanceDate() {
    return new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Kolkata",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
    }).format(new Date());
}

function getPreviousAttendanceDate() {
    const [year, month, day] = getAttendanceDate().split("-").map(Number);

    return new Date(Date.UTC(year, month - 1, day - 1))
        .toISOString()
        .slice(0, 10);
}

const ATTENDANCE_SITE = {
    latitude: 19.068434,
    longitude: 72.864481,
};

const ATTENDANCE_RADIUS_METERS = 100;

function getDistanceMeters(lat1, lon1, lat2, lon2) {
    const earthRadiusMeters = 6371000;
    const toRadians = (degrees) => (degrees * Math.PI) / 180;

    const latitudeDifference = toRadians(lat2 - lat1);
    const longitudeDifference = toRadians(lon2 - lon1);

    const a =
        Math.sin(latitudeDifference / 2) ** 2 +
        Math.cos(toRadians(lat1)) *
            Math.cos(toRadians(lat2)) *
            Math.sin(longitudeDifference / 2) ** 2;

    return earthRadiusMeters * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function getAttendanceMinutes() {
    const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone: "Asia/Kolkata",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
    }).formatToParts(new Date());

    const hour = Number(parts.find((p) => p.type === "hour").value);
    const minute = Number(parts.find((p) => p.type === "minute").value);

    return hour * 60 + minute;
}

router.get(
    "/me",
    protect,
    allowRoles("EMPLOYEE", "DOCTOR"),
    async (req, res) => {
        try {
            const attendanceDate = getAttendanceDate();

            const session = await AttendanceSession.findOne({
                user_ref: req.user._id,
                attendance_date: attendanceDate,
            });

            return res.json({
                user: {
                    id: req.user._id,
                    userId: req.user.userId,
                    role: req.user.role,
                },
                attendance_date: attendanceDate,
                attendance: session,
            });
        } catch (err) {
            console.error("Fetch own attendance error:", err);
            return res.status(500).json({
                message: "Failed to fetch attendance",
            });
        }
    },
);

// router.post("/check-in", protect, allowRoles("EMPLOYEE"), async (req, res) => {
//     try {
//         const { qr_token, latitude, longitude, accuracy_m } = req.body;

//         if (
//             typeof qr_token !== "string" ||
//             !Number.isFinite(latitude) ||
//             !Number.isFinite(longitude) ||
//             !Number.isFinite(accuracy_m)
//         ) {
//             return res.status(400).json({
//                 message:
//                     "QR token and valid GPS coordinates/accuracy are required",
//             });
//         }

//         const distanceMeters = getDistanceMeters(
//             latitude,
//             longitude,
//             ATTENDANCE_SITE.latitude,
//             ATTENDANCE_SITE.longitude,
//         );

//         if (distanceMeters > ATTENDANCE_RADIUS_METERS) {
//             return res.status(403).json({
//                 message: "You are outside the permitted attendance area",
//                 distance_meters: Math.round(distanceMeters),
//                 allowed_radius_meters: ATTENDANCE_RADIUS_METERS,
//             });
//         }

//         if (accuracy_m > 50) {
//             return res.status(400).json({
//                 message:
//                     "GPS accuracy is too low. Try again with a clearer GPS signal.",
//                 accuracy_m,
//                 maximum_accuracy_meters: 50,
//             });
//         }

//         let qrPayload;

//         try {
//             qrPayload = jwt.verify(qr_token, process.env.JWT_SECRET);
//         } catch {
//             return res.status(401).json({
//                 message: "QR token is invalid or expired",
//             });
//         }

//         if (qrPayload.purpose !== "attendance_checkin") {
//             return res.status(401).json({
//                 message: "QR token is not valid for attendance check-in",
//             });
//         }

//         const now = new Date();
//         const attendanceDate = getAttendanceDate();

//         const session = await AttendanceSession.create({
//             user_ref: req.user._id,
//             attendance_date: attendanceDate,
//             check_in: now,
//             check_in_verification: {
//                 method: "DYNAMIC_QR",
//                 verified_at: now,
//                 latitude,
//                 longitude,
//                 accuracy_m,
//             },
//             status: "INCOMPLETE",
//             created_by: req.user._id,
//             updated_by: req.user._id,
//         });

//         return res.status(201).json({
//             message: "Check-in recorded",
//             attendance: session,
//         });
//     } catch (err) {
//         if (err.code === 11000) {
//             return res.status(409).json({
//                 message:
//                     "Attendance has already been recorded for this user today",
//             });
//         }

//         console.error("Attendance check-in error:", err);
//         return res.status(500).json({
//             message: "Failed to record check-in",
//         });
//     }
// });

router.post(
    "/check-in",
    protect,
    allowRoles("EMPLOYEE", "DOCTOR"),
    async (req, res) => {
        try {
            const { qr_token, latitude, longitude, accuracy_m } = req.body;

            if (
                typeof qr_token !== "string" ||
                !Number.isFinite(latitude) ||
                !Number.isFinite(longitude) ||
                !Number.isFinite(accuracy_m)
            ) {
                return res.status(400).json({
                    message:
                        "QR token and valid GPS coordinates/accuracy are required",
                });
            }

            const distanceMeters = getDistanceMeters(
                latitude,
                longitude,
                ATTENDANCE_SITE.latitude,
                ATTENDANCE_SITE.longitude,
            );

            if (distanceMeters > ATTENDANCE_RADIUS_METERS) {
                return res.status(403).json({
                    message: "You are outside the permitted attendance area",
                    distance_meters: Math.round(distanceMeters),
                    allowed_radius_meters: ATTENDANCE_RADIUS_METERS,
                });
            }

            if (accuracy_m > 50) {
                return res.status(400).json({
                    message:
                        "GPS accuracy is too low. Try again with a clearer GPS signal.",
                    accuracy_m,
                    maximum_accuracy_meters: 50,
                });
            }

            let qrPayload;

            try {
                qrPayload = jwt.verify(qr_token, process.env.JWT_SECRET);
            } catch {
                return res.status(401).json({
                    message: "QR token is invalid or expired",
                });
            }

            if (qrPayload.purpose !== "attendance_checkin") {
                return res.status(401).json({
                    message: "QR token is not valid for attendance check-in",
                });
            }

            const now = new Date();
            const attendanceDate = getAttendanceDate();

            // Find the user's active planned shift for today
            const roster = await AttendanceRoster.findOne({
                user_ref: req.user._id,
                attendance_date: attendanceDate,
                status: "PLANNED",
            });

            let rosterDeviation = false;
            let deviationReason = null;
            let plannedShift = null;

            if (!roster) {
                rosterDeviation = true;
                deviationReason = "No planned roster";
            } else {
                plannedShift = roster.shift_name;

                const [plannedHour, plannedMinute] = roster.planned_start_time
                    .split(":")
                    .map(Number);

                const plannedStartMinutes = plannedHour * 60 + plannedMinute;

                const gracePeriodEnd = plannedStartMinutes + 15;
                const currentMinutes = getAttendanceMinutes();

                if (currentMinutes > gracePeriodEnd) {
                    rosterDeviation = true;
                    deviationReason =
                        `Late check-in. Planned start: ${roster.planned_start_time}. ` +
                        `Grace period ends at ${String(Math.floor(gracePeriodEnd / 60) % 24).padStart(2, "0")}:${String(gracePeriodEnd % 60).padStart(2, "0")}.`;
                }
            }

            const session = await AttendanceSession.create({
                user_ref: req.user._id,
                attendance_date: attendanceDate,
                planned_shift: plannedShift,
                check_in: now,
                check_in_verification: {
                    method: "DYNAMIC_QR",
                    verified_at: now,
                    latitude,
                    longitude,
                    accuracy_m,
                },
                roster_deviation: rosterDeviation,
                deviation_reason: deviationReason,
                review_status: rosterDeviation ? "PENDING" : null,
                status: rosterDeviation ? "REVIEW_REQUIRED" : "INCOMPLETE",
                created_by: req.user._id,
                updated_by: req.user._id,
            });

            return res.status(201).json({
                message: "Check-in recorded",
                roster_deviation: rosterDeviation,
                deviation_reason: deviationReason,
                attendance: session,
            });
        } catch (err) {
            if (err.code === 11000) {
                return res.status(409).json({
                    message:
                        "Attendance has already been recorded for this user today",
                });
            }

            console.error("Attendance check-in error:", err);
            return res.status(500).json({
                message: "Failed to record check-in",
            });
        }
    },
);

router.get("/qr-token", protect, allowRoles("ADMIN"), (req, res) => {
    try {
        const { action } = req.query;

        if (!["checkin", "checkout"].includes(action)) {
            return res.status(400).json({
                message: "action must be checkin or checkout",
            });
        }

        const now = new Date();

        const qr_token = jwt.sign(
            {
                purpose: `attendance_${action}`,
                nonce: crypto.randomUUID(),
            },
            process.env.JWT_SECRET,
            { expiresIn: "30s" },
        );

        return res.json({
            qr_token,
            expires_at: new Date(now.getTime() + 30_000).toISOString(),
        });
    } catch (err) {
        console.error("Generate attendance QR token error:", err);
        return res.status(500).json({
            message: "Failed to generate attendance QR token",
        });
    }
});

router.post(
    "/check-out",
    protect,
    allowRoles("EMPLOYEE", "DOCTOR"),
    async (req, res) => {
        try {
            const { qr_token, latitude, longitude, accuracy_m } = req.body;

            if (
                typeof qr_token !== "string" ||
                !Number.isFinite(latitude) ||
                !Number.isFinite(longitude) ||
                !Number.isFinite(accuracy_m)
            ) {
                return res.status(400).json({
                    message:
                        "QR token and valid GPS coordinates/accuracy are required",
                });
            }

            const distanceMeters = getDistanceMeters(
                latitude,
                longitude,
                ATTENDANCE_SITE.latitude,
                ATTENDANCE_SITE.longitude,
            );

            if (distanceMeters > ATTENDANCE_RADIUS_METERS) {
                return res.status(403).json({
                    message: "You are outside the permitted attendance area",
                    distance_meters: Math.round(distanceMeters),
                    allowed_radius_meters: ATTENDANCE_RADIUS_METERS,
                });
            }

            if (accuracy_m > 50) {
                return res.status(400).json({
                    message:
                        "GPS accuracy is too low. Try again with a clearer GPS signal.",
                    accuracy_m,
                    maximum_accuracy_meters: 50,
                });
            }

            let qrPayload;

            try {
                qrPayload = jwt.verify(qr_token, process.env.JWT_SECRET);
            } catch {
                return res.status(401).json({
                    message: "QR token is invalid or expired",
                });
            }

            if (qrPayload.purpose !== "attendance_checkout") {
                return res.status(401).json({
                    message: "QR token is not valid for attendance check-out",
                });
            }

            const today = getAttendanceDate();
            const yesterday = getPreviousAttendanceDate();

            const session = await AttendanceSession.findOne({
                user_ref: req.user._id,
                attendance_date: { $in: [today, yesterday] },
                $or: [{ check_out: { $exists: false } }, { check_out: null }],
            }).sort({ attendance_date: -1 });

            if (!session) {
                return res.status(409).json({
                    message: "You must check in before checking out",
                });
            }

            if (session.check_out) {
                return res.status(409).json({
                    message: "You have already checked out today",
                });
            }

            const now = new Date();

            session.check_out = now;
            session.check_out_verification = {
                method: "DYNAMIC_QR",
                verified_at: now,
                latitude,
                longitude,
                accuracy_m,
            };
            session.status = session.roster_deviation
                ? "REVIEW_REQUIRED"
                : "PRESENT";
            session.updated_by = req.user._id;

            await session.save();

            return res.json({
                message: "Check-out recorded",
                attendance: session,
            });
        } catch (err) {
            console.error("Attendance check-out error:", err);
            return res.status(500).json({
                message: "Failed to record check-out",
            });
        }
    },
);

// Admin: Get attendance records pending deviation review
router.get("/admin/review", protect, allowRoles("ADMIN"), async (req, res) => {
    try {
        const { from, to } = req.query;

        const dateFilter = {};

        if (from || to) {
            if (
                (from && !/^\d{4}-\d{2}-\d{2}$/.test(from)) ||
                (to && !/^\d{4}-\d{2}-\d{2}$/.test(to))
            ) {
                return res.status(400).json({
                    message: "Dates must be in YYYY-MM-DD format",
                });
            }

            if (from && to && from > to) {
                return res.status(400).json({
                    message: "'from' date cannot be after 'to' date",
                });
            }

            if (from) dateFilter.$gte = from;
            if (to) dateFilter.$lte = to;
        }

        const filter = {
            roster_deviation: true,
            review_status: { $ne: "REVIEWED" },
        };

        if (Object.keys(dateFilter).length > 0) {
            filter.attendance_date = dateFilter;
        }

        const records = await AttendanceSession.find(filter)
            .populate("user_ref", "userId role")
            .sort({ attendance_date: -1, check_in: -1 });

        res.json({
            count: records.length,
            records,
        });
    } catch (error) {
        console.error("Admin review fetch error:", error);
        res.status(500).json({
            message: "Failed to fetch attendance review records",
        });
    }
});

router.patch(
    "/admin/review/:id",
    protect,
    allowRoles("ADMIN"),
    async (req, res) => {
        try {
            const { admin_review_note } = req.body;

            const session = await AttendanceSession.findOne({
                _id: req.params.id,
                roster_deviation: true,
                review_status: { $ne: "REVIEWED" },
            });

            if (!session) {
                return res.status(404).json({
                    message: "Pending deviation record not found",
                });
            }

            session.review_status = "REVIEWED";
            session.reviewed_by = req.user._id;
            session.reviewed_at = new Date();
            session.admin_review_note = admin_review_note || "";

            await session.save();

            res.json({
                message: "Attendance deviation marked as reviewed",
                record: session,
            });
        } catch (error) {
            console.error("Admin review update error:", error);
            res.status(500).json({
                message: "Failed to update attendance review",
            });
        }
    },
);

router.get(
    "/admin/monthly-report",
    protect,
    allowRoles("ADMIN"),
    async (req, res) => {
        try {
            const { month } = req.query;

            // Validate YYYY-MM
            if (!month || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
                return res.status(400).json({
                    message: "Provide month in YYYY-MM format",
                });
            }

            const startDate = `${month}-01`;

            const [year, monthNumber] = month.split("-").map(Number);

            const lastDay = new Date(
                Date.UTC(year, monthNumber, 0),
            ).getUTCDate();

            const endDate = `${month}-${String(lastDay).padStart(2, "0")}`;

            // Fetch all active doctors and employees
            const users = await User.find({
                role: { $in: ["DOCTOR", "EMPLOYEE"] },
                active: true,
            })
                .select("_id userId role")
                .sort({ role: 1, userId: 1 })
                .lean();

            // Fetch planned shifts for the month
            const rosters = await AttendanceRoster.find({
                attendance_date: {
                    $gte: startDate,
                    $lte: endDate,
                },
                status: "PLANNED",
                user_ref: { $in: users.map((user) => user._id) },
            }).lean();

            // Fetch attendance sessions for the month
            const sessions = await AttendanceSession.find({
                attendance_date: {
                    $gte: startDate,
                    $lte: endDate,
                },
                user_ref: { $in: users.map((user) => user._id) },
            }).lean();

            // Create lookup maps
            const rosterMap = new Map(
                rosters.map((roster) => [
                    `${roster.user_ref.toString()}_${roster.attendance_date}`,
                    roster,
                ]),
            );

            const sessionMap = new Map(
                sessions.map((session) => [
                    `${session.user_ref.toString()}_${session.attendance_date}`,
                    session,
                ]),
            );

            // Build report records
            const records = [];

            // Include every planned shift, even if attendance is missing
            for (const roster of rosters) {
                const key = `${roster.user_ref.toString()}_${roster.attendance_date}`;
                const session = sessionMap.get(key);

                const user = users.find(
                    (item) =>
                        item._id.toString() === roster.user_ref.toString(),
                );

                records.push({
                    user_ref: roster.user_ref,
                    userId: user?.userId,
                    role: user?.role,
                    attendance_date: roster.attendance_date,

                    planned_shift: roster.shift_name,
                    planned_start_time: roster.planned_start_time,
                    planned_end_time: roster.planned_end_time,

                    check_in: session?.check_in || null,
                    check_out: session?.check_out || null,

                    attendance_status: session ? session.status : "ABSENT",

                    roster_deviation: session?.roster_deviation || false,
                    deviation_reason: session?.deviation_reason || null,

                    review_status: session?.review_status || null,
                    reviewed_by: session?.reviewed_by || null,
                    reviewed_at: session?.reviewed_at || null,
                    admin_review_note: session?.admin_review_note || null,
                });
            }

            // Include attendance sessions without a planned roster
            for (const session of sessions) {
                const key = `${session.user_ref.toString()}_${session.attendance_date}`;

                if (rosterMap.has(key)) continue;

                const user = users.find(
                    (item) =>
                        item._id.toString() === session.user_ref.toString(),
                );

                records.push({
                    user_ref: session.user_ref,
                    userId: user?.userId,
                    role: user?.role,
                    attendance_date: session.attendance_date,

                    planned_shift: session.planned_shift || null,
                    planned_start_time: null,
                    planned_end_time: null,

                    check_in: session.check_in || null,
                    check_out: session.check_out || null,

                    attendance_status: session.status,

                    roster_deviation: session.roster_deviation,
                    deviation_reason: session.deviation_reason || null,

                    review_status: session.review_status || null,
                    reviewed_by: session.reviewed_by || null,
                    reviewed_at: session.reviewed_at || null,
                    admin_review_note: session.admin_review_note || null,
                });
            }

            // Sort by date, then user ID
            records.sort((a, b) => {
                if (a.attendance_date !== b.attendance_date) {
                    return a.attendance_date.localeCompare(b.attendance_date);
                }

                return (a.userId || "").localeCompare(b.userId || "");
            });

            // Build per-user monthly summaries
            const summaryMap = new Map();

            for (const user of users) {
                summaryMap.set(user._id.toString(), {
                    user_ref: user._id,
                    userId: user.userId,
                    role: user.role,

                    scheduled_days: 0,
                    present_days: 0,
                    absent_days: 0,
                    incomplete_days: 0,
                    review_required_days: 0,

                    attendance_percentage: 0,

                    deviation_count: 0,
                    reviewed_deviations: 0,
                    pending_reviews: 0,

                    unplanned_attendance_days: 0,
                });
            }

            // Count scheduled days and their attendance outcomes
            for (const roster of rosters) {
                const userKey = roster.user_ref.toString();
                const summary = summaryMap.get(userKey);

                if (!summary) continue;

                const key = `${userKey}_${roster.attendance_date}`;
                const session = sessionMap.get(key);

                summary.scheduled_days++;

                if (!session) {
                    summary.absent_days++;
                } else if (session.status === "PRESENT") {
                    summary.present_days++;
                } else if (session.status === "INCOMPLETE") {
                    summary.incomplete_days++;
                } else if (session.status === "REVIEW_REQUIRED") {
                    summary.review_required_days++;
                }
            }

            // Count deviations and attendance without a planned roster
            for (const session of sessions) {
                const userKey = session.user_ref.toString();
                const summary = summaryMap.get(userKey);

                if (!summary) continue;

                const key = `${userKey}_${session.attendance_date}`;

                if (!rosterMap.has(key)) {
                    summary.unplanned_attendance_days++;
                }

                if (session.roster_deviation) {
                    summary.deviation_count++;

                    if (session.review_status === "REVIEWED") {
                        summary.reviewed_deviations++;
                    } else {
                        summary.pending_reviews++;
                    }
                }
            }

            // Calculate attendance percentage against scheduled days
            const summaries = Array.from(summaryMap.values()).map(
                (summary) => ({
                    ...summary,
                    attendance_percentage:
                        summary.scheduled_days > 0
                            ? Number(
                                  (
                                      (summary.present_days /
                                          summary.scheduled_days) *
                                      100
                                  ).toFixed(2),
                              )
                            : 0,
                }),
            );

            const totals = summaries.reduce(
                (acc, summary) => {
                    acc.scheduled_days += summary.scheduled_days;
                    acc.present_days += summary.present_days;
                    acc.absent_days += summary.absent_days;
                    acc.incomplete_days += summary.incomplete_days;
                    acc.review_required_days += summary.review_required_days;
                    acc.deviation_count += summary.deviation_count;
                    acc.reviewed_deviations += summary.reviewed_deviations;
                    acc.pending_reviews += summary.pending_reviews;
                    acc.unplanned_attendance_days +=
                        summary.unplanned_attendance_days;

                    return acc;
                },
                {
                    scheduled_days: 0,
                    present_days: 0,
                    absent_days: 0,
                    incomplete_days: 0,
                    review_required_days: 0,
                    deviation_count: 0,
                    reviewed_deviations: 0,
                    pending_reviews: 0,
                    unplanned_attendance_days: 0,
                },
            );

            totals.attendance_percentage =
                totals.scheduled_days > 0
                    ? Number(
                          (
                              (totals.present_days / totals.scheduled_days) *
                              100
                          ).toFixed(2),
                      )
                    : 0;

            res.json({
                month,
                start_date: startDate,
                end_date: endDate,
                total_users: users.length,
                total_records: records.length,
                totals,
                records,
                summaries,
            });
        } catch (error) {
            console.error("Monthly attendance report error:", error);

            res.status(500).json({
                message: "Failed to generate monthly attendance report",
            });
        }
    },
);

export default router;
