import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireAuth } from '../auth.js';
import { createCategory, createCategorySchema, deleteCategory, listCategories, patchCategorySchema, updateCategory } from '../categories.js';
import { pool, tx } from '../db.js';
import { parse } from '../validate.js';

const id = z.object({ id: z.uuid() });

export default async function categoryRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireAuth);

  app.get('/categories', async (req) => {
    const { archived } = parse(z.object({ archived: z.stringbool().optional() }), req.query);
    return { items: await listCategories(pool, req.user.id, archived ?? false) };
  });

  app.post('/categories', async (req, reply) => {
    const input = parse(createCategorySchema, req.body);
    const c = await tx((db) => createCategory(db, req.user.id, input));
    reply.code(201);
    return c;
  });

  app.patch('/categories/:id', async (req) => {
    const { id: cid } = parse(id, req.params);
    return tx((db) => updateCategory(db, req.user.id, cid, parse(patchCategorySchema, req.body)));
  });

  /** Tickets in the category must be moved first (`?moveTo=<category id>`). */
  app.delete('/categories/:id', async (req, reply) => {
    const { id: cid } = parse(id, req.params);
    const { moveTo } = parse(z.object({ moveTo: z.uuid().optional() }), req.query);
    await tx((db) => deleteCategory(db, req.user.id, cid, moveTo));
    reply.code(204);
  });
}
