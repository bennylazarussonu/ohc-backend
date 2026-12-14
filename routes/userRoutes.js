import mongoose from "mongoose";
import Worker from "../models/Worker.js";
import express from "express";
import bcrypt from "bcryptjs";
import User from "../models/User.js";
import { protect, allowRoles } from "../middlewares/auth.js";

const router = express.Router();

/**
 * GET all users (Admin only)
 */
router.get("/", protect, allowRoles("ADMIN"), async (req, res) => {
  try {
    const users = await User.find().select("-password").sort({ role: 1, userId: 1 });
    res.json(users);
  } catch (err) {
    res.status(500).json({ message: "Failed to fetch users" });
  }
});

/**
 * CREATE staff (EMPLOYEE) – Admin only
 */
router.post("/add-staff", protect, allowRoles("ADMIN"), async (req, res) => {
  try {
    const { userId, password } = req.body;

    if (!userId || !password) {
      return res.status(400).json({ message: "Username and password required" });
    }

    const exists = await User.findOne({ userId });
    if (exists) {
      return res.status(400).json({ message: "Username already exists" });
    }

    const user = new User({
      userId,
      password,
      role: "EMPLOYEE",
      active: true
    });

    await user.save();

    res.status(201).json({
      message: "Staff user created",
      userId: user.userId
    });

  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Failed to create staff" });
  }
});


/**
 * RESET password (Admin only)
 */
router.put("/reset-password/:id", protect, allowRoles("ADMIN"), async (req, res) => {
  try {
    const { newPassword } = req.body;

    if (!newPassword) {
      return res.status(400).json({ message: "New password required" });
    }

    const user = await User.findById(req.params.id);
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }
    user.password = newPassword;

    // const hashed = await bcrypt.hash(newPassword, 10);
    // user.password = hashed;
    await user.save();

    res.json({
      message: "Password reset successful",
      userId: user.userId
    });

  } catch (err) {
    res.status(500).json({ message: "Failed to reset password" });
  }
});

/**
 * Link an employee login to a Worker record – Admin only.
 * Body: { "worker_ref": "<Worker MongoDB _id>" }
 * Send { "worker_ref": null } to unlink.
 */
router.put("/:id/link-worker", protect, allowRoles("ADMIN"), async (req, res) => {
  try {
    const { worker_ref } = req.body;

    const user = await User.findById(req.params.id);
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    if (user.role !== "EMPLOYEE") {
      return res.status(400).json({
        message: "Only employee accounts can be linked to a Worker record",
      });
    }

    if (worker_ref === null) {
      user.worker_ref = null;
      await user.save();

      return res.json({ message: "Worker link removed" });
    }

    if (!mongoose.isValidObjectId(worker_ref)) {
      return res.status(400).json({ message: "Invalid worker_ref" });
    }

    const worker = await Worker.findById(worker_ref);
    if (!worker) {
      return res.status(404).json({ message: "Worker record not found" });
    }

    const alreadyLinked = await User.findOne({
      worker_ref: worker._id,
      _id: { $ne: user._id },
    });

    if (alreadyLinked) {
      return res.status(409).json({
        message: "This Worker record is already linked to another user",
      });
    }

    user.worker_ref = worker._id;
    await user.save();

    return res.json({
      message: "Employee linked to Worker record",
      userId: user.userId,
      worker_ref: worker._id,
      worker_name: worker.name,
      worker_id: worker.id,
    });
  } catch (err) {
    console.error("Link employee to Worker error:", err);
    return res.status(500).json({ message: "Failed to link employee" });
  }
});

export default router;
