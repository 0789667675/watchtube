import express, { Request, Response } from 'express';
import { z } from 'zod';
import {
  listWtppOversight,
  reviewWtppApplication,
  type WtppOversightResult,
  type WtppReviewOutcome,
} from '../services/wtppReview.service';

export interface WtppOversightRepository {
  list(status?: string): Promise<WtppOversightResult>;
  decide(input: {
    applicationId: string;
    status: 'APPROVED' | 'REJECTED';
    reviewerNotes: string | null;
    reviewerId?: string;
    reviewerRole?: string;
    req?: Request;
  }): Promise<WtppReviewOutcome | null>;
}

const defaultRepository: WtppOversightRepository = {
  list: listWtppOversight,
  decide: reviewWtppApplication,
};

const decisionSchema = z.object({
  status: z.enum(['APPROVED', 'REJECTED']),
  reviewerNotes: z.string().trim().max(1000).optional(),
}).strict().superRefine((value, context) => {
  if (value.status === 'REJECTED' && !value.reviewerNotes) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['reviewerNotes'],
      message: 'A reviewer note is required when rejecting an application.',
    });
  }
});

export function createWtppOversightRouter(
  repository: WtppOversightRepository = defaultRepository,
): express.Router {
  const router = express.Router();

  router.get('/', async (req: Request, res: Response) => {
    try {
      const status = typeof req.query.status === 'string' ? req.query.status : undefined;
      const oversight = await repository.list(status);
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json(oversight);
    } catch (error) {
      console.error('WTP oversight listing failed.', {
        name: error instanceof Error ? error.name : 'UnknownError',
      });
      res.status(503).json({ error: 'WTP oversight is temporarily unavailable.' });
    }
  });

  router.patch('/:id/decision', async (req: Request, res: Response) => {
    const parsedId = z.string().uuid().safeParse(req.params.id);
    const decision = decisionSchema.safeParse(req.body);
    if (!parsedId.success || !decision.success) {
      res.status(400).json({ error: 'Invalid WTP decision or missing rejection reason.' });
      return;
    }

    try {
      const application = await repository.decide({
        applicationId: parsedId.data,
        status: decision.data.status,
        reviewerNotes: decision.data.reviewerNotes || null,
        reviewerId: (req as any).user?.id,
        reviewerRole: (req as any).user?.role,
        req,
      });
      if (!application) {
        res.status(409).json({ error: 'Only pending applications can be decided.' });
        return;
      }
      res.status(200).json({
        id: application.id,
        status: application.status,
        reviewerNotes: application.reviewerNotes,
        reviewedAt: application.reviewedAt,
      });
    } catch (error) {
      console.error('WTP oversight decision failed.', {
        name: error instanceof Error ? error.name : 'UnknownError',
      });
      res.status(500).json({ error: 'WTP decision is temporarily unavailable.' });
    }
  });

  return router;
}

export const wtppOversightRouter = createWtppOversightRouter();
