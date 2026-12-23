import * as z from 'zod';
import { boundedArray, boundedStringRecord } from './boundedCollections.js';

export const AssertionActualSchema = z.object({
  operand: z.string(),
  // Absent when the operand was undefined (such as a missing body field): JSON has no undefined.
  value: z.unknown().optional(),
});

export const AssertionResultSchema = z.object({
  expr: z.string(),
  passed: z.boolean(),
  error: z.string().optional(),
  actual: boundedArray(AssertionActualSchema).optional(),
});

export const TestResultSchema = z.object({
  name: z.string(),
  passed: z.boolean(),
  skipped: z.boolean().optional(),
  assertions: boundedArray(AssertionResultSchema),
  durationMs: z.number(),
  error: z.string().optional(),
  captures: boundedStringRecord().optional(),
  responseStatus: z.number().optional(),
  responseBody: z.unknown().optional(),
  responseHeaders: boundedStringRecord().optional(),
});

export const SuiteResultSchema = z.object({
  name: z.string(),
  tags: boundedArray(z.string()),
  tests: boundedArray(TestResultSchema),
});

export const RunResultSchema = z.object({
  suites: boundedArray(SuiteResultSchema),
  total: z.number(),
  passed: z.number(),
  failed: z.number(),
  skipped: z.number(),
  durationMs: z.number(),
});

export type AssertionResult = z.infer<typeof AssertionResultSchema>;
export type TestResult = z.infer<typeof TestResultSchema>;
export type SuiteResult = z.infer<typeof SuiteResultSchema>;
export type RunResult = z.infer<typeof RunResultSchema>;
