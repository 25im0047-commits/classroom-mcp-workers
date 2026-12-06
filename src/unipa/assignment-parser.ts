import { z } from "zod";
import { type HtmlDocument, text } from "./jsf";
import { digest } from "./notices";
import { UNIPA_PORTAL, UnipaError, type AssignmentCheck } from "./types";

export const tableId = "funcForm:gakKdiTstList";
export function unexpected(check: AssignmentCheck): never {
  throw new UnipaError("FORMAT_CHANGED", undefined, check);
}
const dateValue = z.union([
  z.iso.date(),
  z.iso.datetime({ offset: true }).refine((v) => v.endsWith("+09:00")),
]);
const assignmentSchema = z.object({
  id: z.string().regex(/^[a-f0-9]{64}:\d+$/),
  courseName: z.string().min(1).max(256),
  title: z.string().min(1).max(2000),
  windowStart: dateValue,
  windowEnd: dateValue,
  submitted: z.boolean(),
  submittedAt: dateValue.optional(),
  statusText: z.string().min(1).max(100),
  officialUrl: z.literal(UNIPA_PORTAL),
});
export const assignmentSnapshotSchema = z
  .object({
    schemaVersion: z.literal(1),
    fetchedAt: z.iso.datetime(),
    complete: z.boolean(),
    totalCount: z.number().int().min(0).max(1000),
    assignments: z.array(assignmentSchema).max(1000),
  })
  .refine((s) => s.assignments.length === s.totalCount);
export type AssignmentSnapshot = z.infer<typeof assignmentSnapshotSchema>;
export type Assignment = z.infer<typeof assignmentSchema>;

function dateValueFromCell(value: string, check: AssignmentCheck) {
  const m =
    /^(\d{4})\/(\d{2})\/(\d{2})(?:\([日月火水木金土]\))?(?:\s+(\d{2}):(\d{2}))?$/.exec(
      value,
    );
  if (!m) return unexpected(check);
  const day = m[1] + "-" + m[2] + "-" + m[3];
  const result = m[4] ? day + "T" + m[4] + ":" + m[5] + ":00+09:00" : day;
  if (!dateValue.safeParse(result).success) return unexpected(check);
  return result;
}

export function countOnScreen(doc: HtmlDocument) {
  const table = doc.getElementById(tableId) ?? unexpected("list.table");
  const labels = new Set(
    Array.from(table.querySelectorAll(".ui-paginator-current"), text),
  );
  if (labels.size !== 1) return undefined;
  const match = /^(\d+)件\s*\(\s*1\s*\/\s*(\d+)\s*\)$/.exec([...labels][0]!);
  return match
    ? { total: Number(match[1]), pages: Number(match[2]) }
    : undefined;
}

export async function parseAssignmentRows(
  doc: HtmlDocument,
  course: { code: string; name: string },
  first: number,
  occurrences: Map<string, number>,
) {
  const body = doc.getElementById(tableId + "_data") ?? unexpected("list.body");
  const table = body.parentElement ?? unexpected("list.table");
  const headers = Array.from(table.querySelectorAll("thead th"), text);
  const indices = [
    "課題名",
    "課題提出開始日時",
    "課題提出終了日時",
    "ステータス",
    "未提出",
    "提出日時",
  ].map((h) => {
    const index = headers.indexOf(h);
    if (index < 0 || index !== headers.lastIndexOf(h))
      return unexpected("list.header");
    return index;
  });
  const rows = Array.from(body.querySelectorAll(":scope > tr"));
  const assignments: Assignment[] = [];
  if (rows.length === 1 && text(rows[0]!) === "対象データがありません。")
    return { assignments, rowCount: 0, complete: first === 0 };
  if (!rows.length || rows.length > 250) return unexpected("list.rows");
  let complete = true;
  for (const [offset, row] of rows.entries()) {
    if (row.getAttribute("data-ri") !== String(first + offset))
      return unexpected("row.index");
    const cells = row.querySelectorAll(":scope > td");
    if (cells.length !== headers.length) return unexpected("row.width");
    const [title, start, end, statusText, mark, stamp] = indices.map((i) =>
      text(cells[i]!),
    ) as [string, string, string, string, string, string];
    if (!title || title.length > 2000 || !statusText || statusText.length > 100)
      return unexpected("row.title-status");
    const windowStart = dateValueFromCell(start, "row.start"),
      windowEnd = dateValueFromCell(end, "row.end");
    if (
      windowEnd < windowStart &&
      !(windowEnd.length === 10 && windowStart.startsWith(windowEnd))
    )
      return unexpected("row.window-order");
    const submittedAt = stamp
      ? dateValueFromCell(stamp, "row.submitted-at")
      : undefined;
    // Registration status and attempt limit do not describe this student's submission.
    if (!((mark === "○" && !submittedAt) || (mark === "" && submittedAt))) {
      complete = false;
      continue;
    }
    const key = await digest(
      JSON.stringify([course.code, course.name, title, windowStart, windowEnd]),
    );
    const n = (occurrences.get(key) ?? 0) + 1;
    occurrences.set(key, n);
    assignments.push({
      id: key + ":" + n,
      courseName: course.name,
      title,
      windowStart,
      windowEnd,
      statusText,
      submitted: !!submittedAt,
      ...(submittedAt ? { submittedAt } : {}),
      officialUrl: UNIPA_PORTAL,
    });
  }
  return { assignments, rowCount: rows.length, complete };
}

export function isClosed(end: string, now: number) {
  if (end.length === 10)
    return end < new Date(now + 9 * 3600000).toISOString().slice(0, 10);
  return Date.parse(end) <= now;
}
