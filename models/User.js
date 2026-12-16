import mongoose from "mongoose";
import bcrypt from "bcryptjs";

const userSchema = new mongoose.Schema(
    {
        userId: { type: String, unique: true, required: true },
        password: { type: String, required: true },
        role: {
            type: String,
            enum: ["ADMIN", "DOCTOR", "EMPLOYEE"],
            required: true,
        },
        worker_ref: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Worker",
            default: null,
        },
        attendance_name: { type: String, trim: true, default: "" },
        attendance_designation: { type: String, trim: true, default: "" },
        attendance_category: { type: String, trim: true, default: "" },
        attendance_monthly_rate: { type: Number, min: 0, default: 0 },
        active: { type: Boolean, default: true },
    },
    { timestamps: true },
);

// hash password
userSchema.pre("save", async function () {
  if (!this.isModified("password")) return;
  this.password = await bcrypt.hash(this.password, 10);
});

export default mongoose.model("User", userSchema);
