import { describe, it, expect, vi } from "vitest";
import {
  assignmentPage,
  assignmentRow,
  profileEntry,
  listEntry,
  zeroRow,
  tableId,
  paths,
} from "./unipa-assignment-fixtures";
import { loginHtml, partial } from "./unipa-fixtures";
import { collectAssignments } from "../src/unipa/assignments";
import { parseAssignmentRows, isClosed } from "../src/unipa/assignment-parser";
import { UnipaService } from "../src/unipa/snapshot";
import { html } from "../src/unipa/jsf";

const credentials = { userId: "synthetic-id", password: "test-password" };
const owner = { userId: "test-owner", email: "test@example.org" };
const course = { code: "ABC1", name: "科目0" };
const rotated = partial([
  [
    "funcLeftForm:j_id1",
    '<div id="funcLeftForm:j_id1"><input type="hidden" name="rx-token" value="synthetic-new"></div>',
  ],
]);
function flow(pages: string[]) {
  const calls: { url: string; fields: URLSearchParams }[] = [];
  const fetcher = vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, fields: new URLSearchParams(String(init.body ?? "")) });
    if (!pages.length) throw Error("unexpected request");
    return new Response(pages.shift());
  });
  return { calls, fetcher, transport: fetcher as typeof fetch };
}
function fixture(page = assignmentPage()) {
  return [
    loginHtml,
    profileEntry,
    listEntry,
    page,
    rotated,
    assignmentPage(1, 0, zeroRow),
  ];
}
function store() {
  const values = new Map<string, string>();
  const kv = {
    get: async (k: string) => JSON.parse(values.get(k) ?? "null"),
    put: async (k: string, v: string) => values.set(k, v),
    delete: async (k: string) => values.delete(k),
  } as unknown as KVNamespace;
  const env = {
    ALLOWED_EMAILS: owner.email,
    UNIPA_USER_ID: credentials.userId,
    UNIPA_PASSWORD: credentials.password,
    UNIPA_SNAPSHOTS: kv,
  };
  return { env, values };
}
describe("UNIPA assignment list", () => {
  it("follows only menu, list and course selectors, rotating transient fields", async () => {
    const f = flow(fixture());
    const result = await collectAssignments(
      credentials,
      undefined,
      f.transport,
    );
    expect(result).toMatchObject({
      complete: true,
      totalCount: 2,
      assignments: [
        {
          courseName: "科目0",
          submitted: false,
          windowEnd: "2025-12-08T19:00:00+09:00",
          statusText: "受付終了",
        },
        {
          submitted: true,
          submittedAt: "2025-12-06T11:06:00+09:00",
          statusText: "受付終了",
        },
      ],
    });
    expect(f.calls.map((r) => new URL(r.url).pathname)).toEqual([
      "/uprx/",
      "/uprx/up/pk/pky001/Pky00101.xhtml",
      paths.portal,
      paths.profile,
      paths.list,
      paths.list,
    ]);
    expect(f.calls[2].fields.get("rx.sync.source")).toBe("funcForm:j_idt21");
    expect(f.calls[5].fields.get("rx-token")).toBe("synthetic-new");
    expect(f.calls[5].fields.get("javax.faces.ViewState")).toBe(
      "synthetic-updated-state",
    );
    expect(f.calls[5].fields.get("rx.sync.source")).toBe(
      "funcLeftForm:j_idt10:1:j_idt22:0:j_idt25",
    );
    expect(
      f.calls.flatMap((r) => [...r.fields.keys()]).join(","),
    ).not.toContain("DETAIL");
    expect(JSON.stringify(result)).not.toMatch(
      /synthetic|非公開テスト名|FORBIDDEN/,
    );
  });
  it.each([
    [profileEntry.replace("日表示", "別表示"), "portal.day-tab"],
    [
      profileEntry.replace('href="#funcForm:day"', 'href="#missing"'),
      "portal.day-panel",
    ],
    [
      profileEntry.replace(
        'id="funcForm:j_idt21" title="クラスプロファイルトップ画面を表示します。"',
        'id="funcForm:j_idt21" title="private-example"',
      ),
      "portal.profile-link",
    ],
  ])(
    "identifies the failed portal check without exposing page text or retrying",
    async (portal, check) => {
      const { env, values } = store();
      const f = flow([loginHtml, portal]);
      const service = new UnipaService(env, owner, undefined, f.transport);
      for (const includeClosed of [true, false]) {
        await expect(
          service.listAssignments(includeClosed),
        ).rejects.toMatchObject({ code: "FORMAT_CHANGED", check });
      }
      expect(f.calls).toHaveLength(2);
      expect([...values.values()].join("")).not.toMatch(
        /test-state|private-example|クラスプロファイル/,
      );
    },
  );
  it.each([
    ["24_s", "other_s", "course.switch-widget"],
    [
      '24_s" type="text/javascript"',
      '24_s" src="/elsewhere" type="text/javascript"',
      "course.switch-widget",
    ],
    [
      "</script><button",
      "</script><span></span><button",
      "course.switch-button",
    ],
    [
      'class="dispNone">非表示',
      'class="dispNone" formaction="/elsewhere">非表示',
      "course.switch-button",
    ],
    [
      "confirmIfModified($(this).next());;",
      "otherCommand();",
      "course.switch-helper",
    ],
    ["g:false,onco:", "g:true,onco:", "course.switch-link"],
  ])(
    "rejects an unexpected course control before either POST (%s)",
    async (from, to, check) => {
      const f = flow(fixture(assignmentPage().replaceAll(from, to)));
      await expect(
        collectAssignments(credentials, undefined, f.transport),
      ).rejects.toMatchObject({ code: "FORMAT_CHANGED", check });
      expect(f.calls).toHaveLength(4);
    },
  );
  it("also accepts adjacent course buttons when widget initialization has already run", async () => {
    const f = flow(
      fixture(assignmentPage().replace(/<script[^>]*>[\s\S]*?<\/script>/g, "")),
    );
    await expect(
      collectAssignments(credentials, undefined, f.transport),
    ).resolves.toMatchObject({ complete: true });
  });
  it("reads subsequent pages using page events and global row indices", async () => {
    const page = assignmentPage(
      0,
      26,
      Array.from({ length: 25 }, (_, i) => assignmentRow(i)).join(""),
    );
    const pages = fixture(page);
    pages.splice(4, 0, partial([[tableId, assignmentRow(25)]]));
    const f = flow(pages);
    const r = await collectAssignments(credentials, undefined, f.transport);
    expect(r.complete).toBe(true);
    expect(r.totalCount).toBe(26);
    expect(f.calls[4].fields.get(tableId + "_first")).toBe("25");
    expect(f.calls[4].fields.get("javax.faces.behavior.event")).toBe("page");
  });
  it("preserves date-only precision, and filters by Japan calendar day or exact end", async () => {
    const rows = assignmentPage().replaceAll(
      "2025/12/08(月) 19:00",
      "2025/12/08",
    );
    const r = await parseAssignmentRows(html(rows), course, 0, new Map());
    expect(r.assignments[0].windowEnd).toBe("2025-12-08");
    expect(isClosed("2025-12-08", Date.parse("2025-12-08T14:59:59Z"))).toBe(
      false,
    );
    expect(isClosed("2025-12-08", Date.parse("2025-12-08T15:00:00Z"))).toBe(
      true,
    );
    expect(
      isClosed("2025-12-08T19:00:00+09:00", Date.parse("2025-12-08T10:00:00Z")),
    ).toBe(true);
  });
  it.each([
    ["contradictory status", assignmentPage().replace("○", ""), 1],
    ["missing count", assignmentPage().replace("2件", "件"), 2],
    ["count mismatch", assignmentPage(0, 3), 2],
  ])("marks %s incomplete", async (_, page, n) => {
    const f = flow(fixture(page as string));
    const r = await collectAssignments(credentials, undefined, f.transport);
    expect(r.complete).toBe(false);
    expect(r.totalCount).toBe(n);
  });
  it.each([
    [
      "form action",
      assignmentPage().replace(paths.list, "/uprx/up/jg/jga005/Jga00502.xhtml"),
      4,
    ],
    [
      "hidden button class",
      assignmentPage().replaceAll(
        'class="dispNone">非表示',
        'class="submitWork">提出',
      ),
      4,
    ],
    [
      "unrecognized column",
      assignmentPage().replace("<th>未提出", "<th>別項目"),
      4,
    ],
  ])("stops on changed %s before course selection", async (_, page, n) => {
    const f = flow(fixture(page as string));
    await expect(
      collectAssignments(credentials, undefined, f.transport),
    ).rejects.toMatchObject({ code: "FORMAT_CHANGED" });
    expect(f.calls.length).toBe(n);
  });
  it("refuses a 307 redirect of a list POST to a submission screen", async () => {
    const f = flow([loginHtml, profileEntry]);
    const transport = vi.fn(async (u, init) =>
      f.calls.length < 2
        ? f.transport(u, init)
        : new Response(null, {
            status: 307,
            headers: { Location: "/uprx/up/jg/jga005/Jga00502.xhtml" },
          }),
    );
    await expect(
      collectAssignments(credentials, undefined, transport),
    ).rejects.toMatchObject({ code: "FORMAT_CHANGED" });
    expect(transport).toHaveBeenCalledTimes(3);
  });
  it.each([true, false])(
    "shares the auth pause across both lists, assignments first %s",
    async (first) => {
      const { env } = store(),
        f = flow([loginHtml, loginHtml]);
      const s = new UnipaService(env, owner, undefined, f.transport);
      await expect(
        first ? s.listAssignments() : s.list(),
      ).rejects.toMatchObject({ code: "AUTH_REJECTED" });
      await expect(
        first ? s.list() : s.listAssignments(),
      ).rejects.toMatchObject({ code: "AUTH_REJECTED" });
      expect(f.calls.length).toBe(2);
    },
  );
  it("shares cache across filters and returns stale data on failure only within 24h", async () => {
    const { env } = store(),
      f = flow(fixture()),
      s = new UnipaService(env, owner, undefined, f.transport);
    const r = await s.listAssignments();
    expect(r.unsubmittedCount).toBe(1);
    expect((await s.listAssignments(false)).totalCount).toBe(0);
    expect((await s.status()).lastSuccessAt).toBe(null);
    expect(f.calls.length).toBe(6);
    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now + 16 * 60000);
    expect(await s.listAssignments()).toMatchObject({
      stale: true,
      warnings: ["NETWORK_ERROR"],
      totalCount: 2,
    });
    await s.listAssignments();
    expect(f.calls.length).toBe(7);
    vi.spyOn(Date, "now").mockReturnValue(now + 25 * 3600000);
    await expect(s.listAssignments()).rejects.toMatchObject({
      code: "NETWORK_ERROR",
    });
  });
});
