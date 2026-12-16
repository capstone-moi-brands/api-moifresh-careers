import { Request, Response } from 'express';
import { db } from '../prisma/db';
import { requestScreening, extractRequiredSkills, type ScreeningOutcome } from '../services/screening.service';
import { buildCandidateProfile, extractCvText } from '../services/cv-analysis.service';

/** Serialisasi aman ke string JSON (dipakai untuk kolom daftar/objek). */
const toJson = (value: unknown): string => {
    try {
        return JSON.stringify(value ?? null);
    } catch {
        return 'null';
    }
};

/**
 * Menyimpan status proses screening pada record lamaran.
 * Nilai: PENDING | PROCESSING | COMPLETED | FAILED | SKIPPED.
 */
const setScreeningState = async (
    applicationId: string,
    screeningStatus: string,
    screeningError: string | null = null
): Promise<void> => {
    await db.orm.public.Application
        .where({ id: String(applicationId) })
        .update({ screeningStatus, screeningError });
};

/**
 * Menjalankan AI screening untuk sebuah lamaran lalu menyimpan SELURUH hasilnya.
 *
 * Alur:
 * 1. Tandai lamaran sebagai PROCESSING.
 * 2. Ekstraksi teks CV PDF + susun profil kandidat terstruktur (skill/pendidikan/pengalaman).
 * 3. Ambil data lowongan terbaru dari database (via `jobId` lamaran) lalu panggil
 *    layanan AI dengan konteks lengkap (judul posisi, deskripsi, persyaratan,
 *    teks CV, dan surat lamaran).
 * 4. Simpan detail terstruktur (skor, justifikasi, kelebihan, gap, rekomendasi,
 *    pertanyaan wawancara, sub-skor, dsb.) lalu tandai COMPLETED.
 *
 * Kegagalan layanan AI TIDAK menggagalkan pelamaran: lamaran hanya ditandai FAILED
 * dan fungsi mengembalikan `null`.
 */
export const evaluateAndSaveAIScreening = async (applicationId: string) => {
    const application = await db.orm.public.Application
        .where({ id: String(applicationId) })
        .include('job')
        .include('user')
        .first();

    if (!application) return null;

    await setScreeningState(applicationId, 'PROCESSING');

    const candidateName = application.user?.name || 'Pelamar';
    const jobTitle = application.job?.title || '';
    const jobDescription = application.job?.description || '';
    const jobRequirements = application.job?.requirements || '';

    // Ekstraksi teks CV (PDF) — best-effort; bila gagal/scan, hasilnya kosong.
    let cvText = '';
    try {
        cvText = await extractCvText(application.cvUrl);
    } catch {
        cvText = '';
    }

    // Turunkan profil kandidat terstruktur agar penilaian AI lebih akurat.
    const profile = buildCandidateProfile({
        cvText,
        qualification: application.qualification,
        coverLetter: application.coverLetter,
        jobRequirements,
        jobDescription,
    });

    let outcome: ScreeningOutcome | null = null;
    try {
        outcome = await requestScreening(
            {
                candidateId: application.userId ?? null,
                fullName: candidateName,
                email: application.user?.email ?? null,
                education: profile.education,
                desiredPosition: jobTitle || 'Posisi Pekerjaan',
                jobDescription,
                jobRequirements,
                cvText,
                coverLetter: application.coverLetter,
                skills: profile.skills,
                certifications: profile.certifications,
                experienceYears: profile.experienceYears,
            },
            jobTitle,
            application.jobId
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
        // Service gagal/timeout: jangan menyimpan skor palsu. Tandai FAILED agar
        // HRD tahu screening perlu dijalankan ulang (POST /api/screenings/:id).
        await setScreeningState(
            applicationId,
            'FAILED',
            'Layanan AI screening tidak merespons atau gagal. Silakan jalankan ulang screening dari dashboard.'
        );
        return null;
    }

    const screeningData = {
        aiScore: outcome.aiScore,
        aiInsight: outcome.aiInsight,
        decision: outcome.decision,
        decisionThreshold: outcome.decisionThreshold,
        scoreJustification: outcome.scoreJustification,
        summary: outcome.summary,
        strengths: toJson(outcome.strengths),
        gaps: toJson(outcome.gaps),
        recommendation: outcome.recommendation,
        interviewQuestions: toJson(outcome.interviewQuestions),
        matchedSkills: toJson(outcome.matchedSkills),
        missingSkills: toJson(outcome.missingSkills),
        subScores: toJson(outcome.subScores),
        jobPosition: outcome.jobPosition,
        modelVersion: outcome.modelVersion,
        mode: outcome.mode,
        rawResponse: toJson(outcome.raw),
    };

    const existingScreening = await db.orm.public.ScreeningResult
        .where({ applicationId: String(applicationId) })
        .first();

    const screeningResult = existingScreening
        ? await db.orm.public.ScreeningResult
              .where({ applicationId: String(applicationId) })
              .update(screeningData)
        : await db.orm.public.ScreeningResult.create({
              applicationId: String(applicationId),
              ...screeningData,
          });

    await db.orm.public.Application
        .where({ id: String(applicationId) })
        .update({ status: 'SCREENED', screeningStatus: 'COMPLETED', screeningError: null });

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

/**
 * Menjalankan ULANG AI screening untuk sebuah lamaran (khusus HR).
 *
 * Alur: ambil ulang `application` beserta data lowongan terbaru dari database,
 * panggil `requestScreening` ulang (yang selalu menarik `job.title`,
 * `job.description`, & `job.requirements` terbaru dari DB), lalu simpan hasilnya
 * secara upsert ke `ScreeningResult` milik lamaran tersebut. Berguna untuk
 * pengujian maupun saat HRD mengubah deskripsi/kualifikasi lowongan dan ingin
 * menilai ulang pelamar tanpa menunggu alur pelamaran baru.
 */
export const rescreenApplication = async (req: Request, res: Response): Promise<void> => {
    try {
        const applicationId = Array.isArray(req.params.applicationId)
            ? req.params.applicationId[0]
            : req.params.applicationId;

        if (!applicationId) {
            res.status(400).json({ message: 'ID lamaran wajib disertakan!' });
            return;
        }

        // Ambil ulang lamaran beserta data lowongan terbaru langsung dari database.
        const application = await db.orm.public.Application
            .where({ id: String(applicationId) })
            .include('job')
            .first();

        if (!application) {
            res.status(404).json({ message: 'Lamaran tidak ditemukan!' });
            return;
        }

        // Data lowongan terbaru yang dipakai AI + `required_skills` dinamis yang
        // dikirim ke payload. Dicatat ringkas untuk verifikasi (tanpa PII kandidat).
        const jobTitle = application.job?.title ?? '';
        const jobRequirements = application.job?.requirements ?? '';
        const jobDescription = application.job?.description ?? '';
        const requiredSkills = extractRequiredSkills(jobRequirements, jobDescription);

        console.log(
            `[rescreen] application=${applicationId} | job.title="${jobTitle}" | ` +
                `job.requirements="${jobRequirements}" | required_skills=${JSON.stringify(requiredSkills)}`
        );

        // `evaluateAndSaveAIScreening` memanggil `requestScreening` ulang dengan data
        // lowongan terbaru lalu meng-upsert `ScreeningResult` (update bila sudah ada,
        // create bila belum) dan menandai lamaran sebagai SCREENED/COMPLETED.
        const screeningResult = await evaluateAndSaveAIScreening(String(applicationId));
        if (!screeningResult) {
            console.warn(
                `[rescreen] application=${applicationId} | aiScore=- (layanan screening gagal/tidak tersedia)`
            );
            res.status(503).json({
                message: 'Layanan screening sedang tidak tersedia. Silakan coba beberapa saat lagi.',
            });
            return;
        }

        console.log(
            `[rescreen] application=${applicationId} | aiScore=${screeningResult.aiScore} | ` +
                `decision=${screeningResult.decision ?? '-'} | mode=${screeningResult.mode ?? '-'}`
        );

        res.status(200).json({
            message: 'Screening AI berhasil dijalankan ulang dengan data lowongan terbaru!',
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
