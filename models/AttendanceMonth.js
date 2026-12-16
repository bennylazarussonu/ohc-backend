import mongoose from "mongoose";

const attendanceMonthSchema = new mongoose.Schema(
  {
    month: {
      type: String,
      required: true,
      match: /^\d{4}-(0[1-9]|1[0-2])$/,
      unique: true,
    },
    status: { type: String, enum: ["OPEN", "LOCKED"], default: "OPEN" },
    paid_day_weights: {
      type: mongoose.Schema.Types.Mixed,
      default: () => ({ P: 1, W: 1, PH: 1, CO: 1, A: 0, L: 0 }),
    },
    locked_at: Date,
    locked_by: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    created_by: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    updated_by: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true },
);

export default mongoose.model("AttendanceMonth", attendanceMonthSchema);
