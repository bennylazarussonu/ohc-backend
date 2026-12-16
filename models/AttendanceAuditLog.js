import mongoose from "mongoose";

const attendanceAuditLogSchema = new mongoose.Schema(
  {
    month: { type: String, required: true, match: /^\d{4}-(0[1-9]|1[0-2])$/ },
    staff_ref: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    employee_code: { type: String, default: "" },
    staff_name: { type: String, default: "" },
    date: { type: String, default: "" },
    field: { type: String, required: true },
    before_value: { type: mongoose.Schema.Types.Mixed },
    after_value: { type: mongoose.Schema.Types.Mixed },
    changed_by: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true },
);

attendanceAuditLogSchema.index({ month: 1, createdAt: -1 });

export default mongoose.model("AttendanceAuditLog", attendanceAuditLogSchema);
