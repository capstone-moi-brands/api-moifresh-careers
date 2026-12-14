import { Request, Response } from 'express';
import { db } from '../prisma/db';
import { requestScreening, type ScreeningOutcome } from '../services/screening.service';

export const evaluateAndSaveAIScreening = async (applicationId: string) => {
    const application = await db.orm.public.Application
        .where({ id: String(applicationId) })
        .include('job')
        .include('user')
        .first();

    if (!application) return null;

    const candidateName = application.user?.name || 'Pelamar';
    const jobTitle = application.job?.title || '';
    const desiredPosition = application.job?.title || 'Posisi Pekerjaan';

    // Panggil layanan MOI Screening FastAPI. `requestScreening` sudah menangani
    // timeout/error di dalamnya, namun tetap dibungkus try/catch sebagai lapisan
    // pertahanan agar kegagalan screening tidak pernah menggagalkan pengajuan.
    let outcome: ScreeningOutcome | null = null;
    try {
        outcome = await requestScreening(
            {
                candidateId: application.userId ?? null,
                fullName: candidateName,
                education: null,
                desiredPosition,
            },
            jobTitle
        );
    } catch (error) {
        // Log detail error (tanpa PII mentah kandidat maupun SCREENING_API_KEY).
        console.error(
            `Evaluasi screening AI gagal untuk lamaran ${applicationId}; lamaran tetap diproses tanpa hasil screening.`,
            error
        );
        outcome = null;
    }

    if (!outcome) {
        // Service gagal/timeout: jangan menyimpan skor palsu. Status dibiarkan
        // tetap PENDING sehingga POST /api/applications tetap sukses (201).
        return null;
    }

    const { aiScore, aiInsight } = outcome;

    const existingScreening = await db.orm.public.ScreeningResult
        .where({ applicationId: String(applicationId) })
        .first();

    let screeningResult;
    if (existingScreening) {
        screeningResult = await db.orm.public.ScreeningResult
            .where({ applicationId: String(applicationId) })
            .update({ aiScore, aiInsight });
    } else {
        screeningResult = await db.orm.public.ScreeningResult.create({
            applicationId: String(applicationId),
            aiScore,
            aiInsight,
        });
    }

    await db.orm.public.Application
        .where({ id: String(applicationId) })
        .update({ status: 'SCREENED' });

    return screeningResult;
};

export const screenApplication = async (req: Request, res: Response): Promise<void> => {
    try {
        const applicationId = Array.isArray(req.params.applicationId)
            ? req.params.applicationId[0]
            : req.params.applicationId;

        const screeningResult = await evaluateAndSaveAIScreening(String(applicationId));
        if (!screeningResult) {
            // Bedakan antara lamaran yang tidak ada dengan layanan screening
            // yang sedang tidak tersedia (timeout/gagal merespons).
            const application = await db.orm.public.Application
                .where({ id: String(applicationId) })
                .first();

            if (!application) {
                res.status(404).json({ message: 'Lamaran tidak ditemukan!' });
                return;
            }

            res.status(503).json({
                message: 'Layanan screening sedang tidak tersedia. Silakan coba beberapa saat lagi.',
            });
            return;
        }

        res.status(200).json({
            message: 'Screening AI berhasil dilakukan!',
            screening: screeningResult,
        });
    } catch (error) {
        res.status(500).json({ message: 'Error server', error });
    }
};

export const getScreeningResult = async (req: Request, res: Response): Promise<void> => {
    try {
        const applicationId = Array.isArray(req.params.applicationId)
            ? req.params.applicationId[0]
            : req.params.applicationId;

        const screeningResult = await db.orm.public.ScreeningResult
            .where({ applicationId: String(applicationId) })
            .first();

        if (!screeningResult) {
            res.status(404).json({ message: 'Hasil screening belum tersedia untuk lamaran ini!' });
            return;
        }

        res.status(200).json({ screening: screeningResult });
    } catch (error) {
        res.status(500).json({ message: 'Error server', error });
    }
};
