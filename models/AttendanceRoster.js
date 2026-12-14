
import mongoose from "mongoose";

const attendanceRosterSchema = new mongoose.Schema(
  {
    // Planned attendance belongs to a login account.
    user_ref: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    // Date on which the planned shift begins (India local date).
    attendance_date: {
      type: String,
      required: true,
      match: /^\d{4}-\d{2}-\d{2}$/,
    },

    shift_name: {
      type: String,
      required: true,
      trim: true,
    },

    planned_start_time: {
      type: String,
      required: true,
      match: /^([01]\d|2[0-3]):[0-5]\d$/,
    },

    planned_end_time: {
      type: String,
      required: true,
      match: /^([01]\d|2[0-3]):[0-5]\d$/,
    },

    notes: {
      type: String,
      trim: true,
    },

    status: {
      type: String,
      enum: ["PLANNED", "CANCELLED"],
      default: "PLANNED",
    },

    created_by: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    updated_by: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
  },
  { timestamps: true }
);

// One planned shift per login user per attendance date.
attendanceRosterSchema.index(
  { user_ref: 1, attendance_date: 1 },
  { unique: true }
);

export default mongoose.model(
  "AttendanceRoster",
  attendanceRosterSchema
);
