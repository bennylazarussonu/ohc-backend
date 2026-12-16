import mongoose from "mongoose";

const attendanceDaySchema = new mongoose.Schema(
  {
    date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    roster_code: { type: String, trim: true, default: "" },
    attendance_code: { type: String, trim: true, default: "" },
    note: { type: String, trim: true, default: "" },
  },
  { _id: false },
);

const attendanceMonthlyRecordSchema = new mongoose.Schema(
  {
    month: {
      type: String,
      required: true,
      match: /^\d{4}-(0[1-9]|1[0-2])$/,
    },
    staff_ref: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    employee_code: { type: String, required: true },
    name: { type: String, required: true },
    designation: { type: String, default: "" },
    category: { type: String, default: "" },
    monthly_rate: { type: Number, min: 0, default: 0 },
    days: { type: [attendanceDaySchema], default: [] },
    created_by: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    updated_by: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true },
);

attendanceMonthlyRecordSchema.index(
  { month: 1, staff_ref: 1 },
  { unique: true },
);
attendanceMonthlyRecordSchema.index({ month: 1, employee_code: 1 });

export default mongoose.model(
  "AttendanceMonthlyRecord",
  attendanceMonthlyRecordSchema,
);
