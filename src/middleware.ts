import { defineMiddleware } from 'astro:middleware';
import { createRequestMiddleware } from './server/request-middleware';

export const onRequest = defineMiddleware(createRequestMiddleware());
