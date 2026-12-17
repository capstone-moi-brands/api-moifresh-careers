import 'dotenv/config';
import express, { Request, Response } from 'express';
import cors, { CorsOptions } from 'cors';
import cookieParser from 'cookie-parser';
import path from 'path';
import authRoutes from './routes/auth.routes';
import jobRoutes from './routes/job.routes';
import applicationRoutes from './routes/application.routes';
import screeningRoutes from './routes/screening.routes';
import profileRoutes from './routes/profile.routes';
import { setupSwagger } from './docs/swagger';

const app = express();
const port = process.env.PORT || 3000;

// Origin yang selalu diizinkan untuk development lokal (Vite dev server).
const DEFAULT_DEV_ORIGINS = ['http://localhost:5173'];

// Baca CLIENT_URL dari environment secara dinamis. Mendukung beberapa origin
// yang dipisahkan koma, mis.:
//   CLIENT_URL="https://moibrands.vercel.app,https://www.moibrands.com"
const envOrigins = (process.env.CLIENT_URL ?? '')
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter((origin) => origin.length > 0);

// Gabungkan origin dari environment dengan origin default development (unik).
const allowedOrigins = Array.from(new Set([...DEFAULT_DEV_ORIGINS, ...envOrigins]));

const corsOptions: CorsOptions = {
    origin(origin, callback) {
        // Izinkan request tanpa header Origin (curl, Postman, server-to-server, same-origin).
        if (!origin || allowedOrigins.includes(origin)) {
            callback(null, true);
            return;
        }
        // Origin tidak diizinkan: jangan set header CORS (browser akan memblokir),
        // tetapi jangan melempar error agar tidak menghasilkan HTTP 500.
        callback(null, false);
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    credentials: true,
    optionsSuccessStatus: 204,
};

// CORS harus dipasang sebelum route apa pun agar preflight OPTIONS tertangani lebih dulu.
app.use(cors(corsOptions));

// Tangani preflight OPTIONS secara eksplisit untuk semua path.
app.options(/.*/, cors(corsOptions));

app.use(cookieParser());
app.use(express.json());
app.use('/uploads', express.static(path.join(process.cwd(), 'uploads')));

setupSwagger(app);

app.use('/api/auth', authRoutes);
// Fitur "Perbarui Profil": GET/PUT/PATCH /api/profile (dengan authenticateToken).
app.use('/api/profile', profileRoutes);
app.use('/api/jobs', jobRoutes);
app.use('/api/applications', applicationRoutes);
app.use('/api/screenings', screeningRoutes);
// Alias singular: endpoint re-screening diminta pada path `/api/screening/...`.
app.use('/api/screening', screeningRoutes);

app.get('/', (req: Request, res: Response) => {
    res.json({
        message: 'Welcome to Job Portal MOI Brands API',
        documentation: '/api-docs',
        openapi_spec: '/api-docs.json',
    });
});

app.use((err: Error, _req: Request, res: Response, _next: express.NextFunction) => {
    if (err.name === 'MulterError') {
        res.status(400).json({ message: `Upload error: ${err.message}` });
        return;
    }
    res.status(500).json({ message: err.message || 'Internal server error' });
});

app.listen(port);
