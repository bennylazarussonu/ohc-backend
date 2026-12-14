import mongoose from "mongoose";

const attendanceSessionSchema = new mongoose.Schema(
  {
    // Attendance belongs to the login account.
    user_ref: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    // Local calendar date, formatted as YYYY-MM-DD.
    // A night shift remains assigned to the date it started.
    attendance_date: {
      type: String,
      required: true,
      match: /^\d{4}-\d{2}-\d{2}$/,
    },

    // Planned shift is informational; actual attendance is recorded separately.
    planned_shift: {
      type: String,
      trim: true,
    },
    actual_shift: {
      type: String,
      trim: true,
    },

    check_in: Date,
    check_out: Date,

    check_in_verification: {
      method: {
        type: String,
        enum: ["DYNAMIC_QR"],
      },
      verified_at: Date,
      latitude: Number,
      longitude: Number,
      accuracy_m: Number,
    },

    check_out_verification: {
      method: {
        type: String,
        enum: ["DYNAMIC_QR"],
      },
      verified_at: Date,
      latitude: Number,
      longitude: Number,
      accuracy_m: Number,
    },

    // Review flags are separate from attendance correction.
    roster_deviation: {
      type: Boolean,
      default: false,
    },
    deviation_reason: {
      type: String,
      trim: true,
    },

    // Admin review tracking
review_status: {
  type: String,
  enum: ["PENDING", "REVIEWED"],
  default: null,
},
reviewed_by: {
  type: mongoose.Schema.Types.ObjectId,
  ref: "User",
},
reviewed_at: {
  type: Date,
},
admin_review_note: {
  type: String,
  trim: true,
},

    status: {
      type: String,
      enum: ["INCOMPLETE", "PRESENT", "REVIEW_REQUIRED"],
      default: "INCOMPLETE",
    },

    created_by: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
    updated_by: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
  },
  { timestamps: true }
);

// One attendance session per login user per attendance date.
attendanceSessionSchema.index(
  { user_ref: 1, attendance_date: 1 },
  { unique: true }
);

export default mongoose.model(
  "AttendanceSession",
  attendanceSessionSchema
);