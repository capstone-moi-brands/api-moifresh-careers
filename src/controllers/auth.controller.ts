import { Request, Response } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { db } from "../prisma/db";
import { serializeUser } from "./profile.controller";

export const register = async (req: Request, res: Response): Promise<void> => {
  try {
    const { name, email, password, role } = req.body;

    const existingUser = await db.orm.public.User.where({ email }).first();
    if (existingUser) {
      res.status(400).json({ message: "Email sudah terdaftar!" });
      return;
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const newUser = await db.orm.public.User.create({
      name,
      email,
      password: hashedPassword,
      role: role || "APPLICANT",
    });

    const token = jwt.sign(
      { id: newUser.id, role: newUser.role },
      process.env.JWT_SECRET as string,
      { expiresIn: "1d" },
    );

    res.cookie("token", token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });

    res.status(201).json({ message: "Register berhasil!", userId: newUser.id });
  } catch (error) {
    res.status(500).json({ message: "Error server", error });
  }
};

export const login = async (req: Request, res: Response): Promise<void> => {
  try {
    const { email, password } = req.body;

    const user = await db.orm.public.User.where({ email }).first();
    if (!user) {
      res.status(404).json({ message: "User tidak ditemukan!" });
      return;
    }

    const isPasswordValid = await bcrypt.compare(password, user.password);
    if (!isPasswordValid) {
      res.status(401).json({ message: "Password salah!" });
      return;
    }

    const token = jwt.sign(
      { id: user.id, role: user.role },
      process.env.JWT_SECRET as string,
      { expiresIn: "1d" },
    );

    res.cookie("token", token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });

    res.status(200).json({
      message: "Login sukses!",
      token,
      user: { id: user.id, name: user.name, role: user.role },
    });
  } catch (error) {
    res.status(500).json({ message: "Error server", error });
  }
};

export const getUserData = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const userId = req.user?.id;
    if (!userId) {
      res.status(401).json({ message: "Tidak terotentikasi" });
      return;
    }

    const user = await db.orm.public.User.where({ id: userId }).first();
    if (!user) {
      res.status(404).json({ message: "User tidak ditemukan" });
      return;
    }

    // `serializeUser` menyertakan SELURUH field profil (name, phone, location,
    // avatarUrl, isFreshGraduate, careerHistory, education, certifications,
    // skills) namun TANPA field sensitif `password`.
    res.status(200).json({ user: serializeUser(user) });
  } catch (error) {
    res.status(500).json({ message: "Error server", error });
  }
};

export const logout = (_req: Request, res: Response): void => {
  res.clearCookie("token", { path: "/" });
  res.status(200).json({ message: "Logout berhasil!" });
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Mengambil daftar akun dengan role HR (khusus HR).
 * Mengembalikan seluruh field profil aman tanpa password.
 */
export const getHrAccounts = async (
  _req: Request,
  res: Response,
): Promise<void> => {
  try {
    const accounts = await db.orm.public.User.where({ role: "HR" })
      .orderBy((u) => u.createdAt.desc())
      .all();

    res.status(200).json({
      total: accounts.length,
      accounts: accounts.map(serializeUser),
    });
  } catch (error) {
    res.status(500).json({ message: "Error server", error });
  }
};

/**
 * Membuat akun HR baru (khusus HR yang sedang login) tanpa mengubah cookie
 * atau sesi autentikasi admin HR yang sedang aktif.
 */
export const createHrAccount = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const name = typeof body["name"] === "string" ? body["name"].trim() : "";
    const email =
      typeof body["email"] === "string"
        ? body["email"].trim().toLowerCase()
        : "";
    const password =
      typeof body["password"] === "string" ? body["password"] : "";

    if (!name) {
      res.status(400).json({ message: "Nama lengkap wajib diisi!" });
      return;
    }

    if (!email || !EMAIL_PATTERN.test(email)) {
      res.status(400).json({ message: "Format email tidak valid!" });
      return;
    }

    if (password.length < 6) {
      res
        .status(400)
        .json({ message: "Password minimal harus 6 karakter!" });
      return;
    }

    const existingUser = await db.orm.public.User.where({ email }).first();
    if (existingUser) {
      res.status(409).json({ message: "Email sudah terdaftar!" });
      return;
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const newUser = await db.orm.public.User.create({
      name,
      email,
      password: hashedPassword,
      role: "HR",
    });

    res.status(201).json({
      message: `Akun HR untuk ${newUser.email} berhasil dibuat!`,
      user: serializeUser(newUser),
    });
  } catch (error) {
    res.status(500).json({ message: "Error server", error });
  }
};
