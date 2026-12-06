import {
  applyPartial,
  assertAuthenticated,
  form,
  html,
  text,
  type HtmlDocument,
  type HtmlElement,
} from "./jsf";
import { loginToPortal } from "./login";
import { UnipaSession, type Page, type Transport } from "./session";
import {
  countOnScreen,
  parseAssignmentRows,
  tableId,
  unexpected,
  type AssignmentSnapshot,
} from "./assignment-parser";

import { UnipaError, type AssignmentCheck } from "./types";

const portal = "/uprx/up/bs/bsa001/Bsa00101.xhtml";
const profile = "/uprx/up/jg/jga001/Jga00101.xhtml";
const list = "/uprx/up/jg/jga005/Jga00501.xhtml";

// Shared transport/JSF failures retain their category; only format errors acquire a marker.
async function checked<T>(check: AssignmentCheck, read: () => Promise<T>) {
  try {
    return await read();
  } catch (error) {
    if (
      error instanceof UnipaError &&
      error.code === "FORMAT_CHANGED" &&
      !error.check
    )
      return unexpected(check);
    throw error;
  }
}
const postPaths = new Set([
  "/uprx/",
  "/uprx/up/pk/pky001/Pky00101.xhtml",
  portal,
  profile,
  list,
]);
type Screen = { doc: HtmlDocument; page: Page };
function screen(page: Page): Screen {
  const doc = html(page.body);
  assertAuthenticated(doc);
  return { doc, page };
}

function navigationForm(s: Screen, id: string, path: string) {
  if (
    !s.doc
      .getElementById(id)
      ?.querySelector('input[name="javax.faces.ViewState"]')
  )
    return unexpected("form.view-state");
  const state = form(s.doc, id, s.page.url);
  if (new URL(state.action).pathname !== path) return unexpected("form.action");
  for (const k of [...state.fields.keys()]) {
    if (
      k !== id &&
      ![
        "rx-token",
        "rx-loginKey",
        "rx-deviceKbn",
        "rx-loginType",
        "javax.faces.ViewState",
      ].includes(k) &&
      !(
        id === "funcLeftForm" && /^funcLeftForm:yobiPanel\d+_collapsed$/.test(k)
      )
    )
      state.fields.delete(k);
  }
  return state;
}

// Resolve the tab through its label and fragment in server HTML. Both portal
// panels contain a profile command; CSS visibility is unavailable in the Worker.
function dayPanel(form: HtmlElement) {
  const tabs = Array.from(
    form.querySelectorAll('[role="tab"] a[href^="#"]'),
  ).filter((a) => text(a) === "日表示");
  const fragment = tabs[0]?.getAttribute("href")?.slice(1);
  if (tabs.length !== 1 || !fragment) return unexpected("portal.day-tab");
  const panels = Array.from(form.querySelectorAll('[role="tabpanel"]')).filter(
    (p) => p.getAttribute("id") === fragment,
  );
  if (panels.length !== 1) return unexpected("portal.day-panel");
  return panels[0]!;
}

async function openLink(
  session: UnipaSession,
  s: Screen,
  path: string,
  match: (a: HtmlElement) => boolean,
) {
  const { action, fields } = navigationForm(s, "funcForm", path);
  const container = s.doc.getElementById("funcForm")!;
  const scope = path === portal ? dayPanel(container) : container;
  const links = Array.from(scope.querySelectorAll("a")).filter(match);
  if (links.length !== 1)
    return unexpected(
      path === portal ? "portal.profile-link" : "profile.assignment-link",
    );
  const a = links[0]!,
    id = a.getAttribute("id");
  if (!id || !/^funcForm:(?:j_idt\d+|\d+)(?::(?:j_idt\d+|\d+))*$/.test(id))
    return unexpected("menu.link-id");
  const handler = a.getAttribute("onclick")?.replace(/\s+/g, "");
  if (
    handler !==
    `syncTransition(this);;PrimeFaces.addSubmitParam('funcForm',{'${id}':'${id}'}).submit('funcForm');returnfalse;`
  )
    return unexpected("menu.link-command");
  fields.set("rx.sync.source", id);
  fields.set(id, id);
  return screen(await session.request(action, fields));
}

function roster(doc: HtmlDocument) {
  const entries = Array.from(
    doc.querySelectorAll("#funcLeftForm .classList"),
  ).map((group) => {
    const anchors = group.querySelectorAll("a");
    if (anchors.length !== 1) return unexpected("roster.link");
    const anchor = anchors[0]!,
      box = anchor.parentElement ?? unexpected("roster.container");
    const codes = [...text(box).matchAll(/\(([A-Za-z0-9_-]+)\)/g)];
    const name = text(anchor);
    const code = codes.at(-1)?.[1];
    if (!code || !name || name.length > 256)
      return unexpected("roster.course-code-name");
    return {
      code,
      name,
      anchor,
      selected: (box.getAttribute("class") ?? "")
        .split(/\s+/)
        .includes("targetClass"),
    };
  });
  if (new Set(entries.filter((e) => e.selected).map((e) => e.code)).size !== 1)
    return unexpected("roster.selected");
  return entries;
}

function stateWrappers(doc: HtmlDocument) {
  return ["funcForm", "funcLeftForm"].flatMap((id) => {
    const p = doc
      .getElementById(id)
      ?.querySelector('input[name="rx-token"]')
      ?.parentElement?.getAttribute("id");
    return p?.startsWith(id + ":") ? [p] : [];
  });
}

async function switchCourse(
  session: UnipaSession,
  s: Screen,
  anchor: HtmlElement,
) {
  const id = anchor.getAttribute("id") ?? "";
  const helper = anchor.nextElementSibling;
  const meta =
    /^PrimeFaces\.ab\(\{s:"([^"]+)",g:false,onco:function\(xhr,status,args\)\{\$\('\.(jy_[\w-]+)'\)\.click\(\);;\}\}\);return false;$/.exec(
      anchor.getAttribute("onclick") ?? "",
    );
  if (
    !/^funcLeftForm:(?:j_idt\d+:\d+:){2}j_idt\d+$/.test(id) ||
    meta?.[1] !== id
  )
    return unexpected("course.switch-link");
  if (
    !helper ||
    helper.tagName !== "BUTTON" ||
    helper.getAttribute("type") !== "button" ||
    !helper.getAttribute("class")?.split(/\s+/).includes(meta[2]!) ||
    helper.getAttribute("onclick") !== "confirmIfModified($(this).next());;"
  )
    return unexpected("course.switch-helper");

  // PrimeFaces removes this widget initializer from the live DOM.
  // The HTTP collector sees it between the two buttons in the same row.
  let submit = helper.nextElementSibling;
  if (submit?.tagName === "SCRIPT") {
    const helperId = helper.getAttribute("id");
    if (
      !helperId ||
      submit.getAttribute("id") !== helperId + "_s" ||
      submit.getAttribute("type") !== "text/javascript" ||
      submit.hasAttribute("src")
    )
      return unexpected("course.switch-widget");
    submit = submit.nextElementSibling;
  }
  const name = submit?.getAttribute("name");
  if (
    !submit ||
    !name ||
    submit.hasAttribute("formaction") ||
    submit.hasAttribute("form") ||
    submit.tagName !== "BUTTON" ||
    submit.getAttribute("type") !== "submit" ||
    submit.getAttribute("onclick") ||
    !submit.getAttribute("class")?.split(/\s+/).includes("dispNone") ||
    submit.getAttribute("id") !== name ||
    !/^j_idt\d+$/.test(name.split(":").at(-1) ?? "") ||
    name.slice(0, name.lastIndexOf(":")) !== id.slice(0, id.lastIndexOf(":"))
  )
    return unexpected("course.switch-button");
  const partial = navigationForm(s, "funcLeftForm", list);
  partial.fields.set("javax.faces.partial.ajax", "true");
  partial.fields.set("javax.faces.source", id);
  partial.fields.set("javax.faces.partial.execute", "@all");
  partial.fields.set(id, id);
  const response = await session.request(partial.action, partial.fields, true);
  await checked("course.partial-response", async () =>
    applyPartial(s.doc, response, stateWrappers(s.doc), { stateOnly: true }),
  );
  const nav = navigationForm(s, "funcLeftForm", list);
  nav.fields.set(name, "");
  nav.fields.set("rx.sync.source", name);
  return screen(await session.request(nav.action, nav.fields));
}

async function nextRows(
  session: UnipaSession,
  s: Screen,
  first: number,
  size: number,
) {
  const { fields, action } = navigationForm(s, "funcForm", list);
  for (const [k, v] of Object.entries({
    "javax.faces.partial.ajax": "true",
    "javax.faces.source": tableId,
    "javax.faces.partial.execute": tableId,
    "javax.faces.partial.render": tableId,
    "javax.faces.behavior.event": "page",
    "javax.faces.partial.event": "page",
    [tableId + "_pagination"]: "true",
    [tableId + "_first"]: String(first),
    [tableId + "_rows"]: String(size),
    [tableId + "_encodeFeature"]: "true",
  }))
    fields.set(k, v);
  applyPartial(
    s.doc,
    await session.request(action, fields, true),
    stateWrappers(s.doc),
    { tableRowsId: tableId },
  );
}

function defaultFilters(doc: HtmlDocument) {
  const filter = (name: string) =>
    doc.getElementById("funcForm:" + name) ?? unexpected("filters.control");
  for (const name of ["kdiGrpSerch_input", "uketsukeJokyoCd_input"]) {
    const sel = filter(name);
    if (
      text(
        sel.querySelector("option[selected]") ??
          sel.querySelector("option") ??
          unexpected("filters.option"),
      ) !== "すべて対象"
    )
      return false;
  }
  return (
    !filter("kdiNameSerch").getAttribute("value") &&
    [
      "tstNo",
      "tstOk",
      "gakKknnZmNo",
      "gakKknnZmOk",
      "inCorsFlg",
      "outCorsFlg",
    ].every((n) => !filter(n + "_input").hasAttribute("checked"))
  );
}

export async function collectAssignments(
  credentials: { userId: string; password: string },
  signal?: AbortSignal,
  transport?: Transport,
): Promise<AssignmentSnapshot> {
  const session = new UnipaSession(signal, transport, postPaths);
  let s = await checked("login.form", () =>
    loginToPortal(session, credentials),
  );
  s = await checked("portal.transition", () =>
    openLink(
      session,
      s,
      portal,
      (a) =>
        a.getAttribute("title") ===
        "クラスプロファイルトップ画面を表示します。",
    ),
  );
  s = await checked("profile.transition", () =>
    openLink(
      session,
      s,
      profile,
      (a) =>
        text(a.querySelector("span.inlineBlock") ?? a) === "課題提出" &&
        text(a.querySelector(".menuEng") ?? a) === "Task submission",
    ),
  );
  const courses = roster(s.doc);
  const active = courses.find((c) => c.selected)!;
  const keys = new Set([active.code, ...courses.map((c) => c.code)]);
  const assignments: AssignmentSnapshot["assignments"] = [];
  const occurrences = new Map<string, number>();
  let complete = true;
  let visited = 0;
  for (const code of keys) {
    const candidates = roster(s.doc);
    const target =
      candidates.find((c) => c.code === code) ?? unexpected("roster.target");
    if (!candidates.some((c) => c.selected && c.code === code)) {
      if (session.remainingRequests < 2) {
        complete = false;
        break;
      }
      s = await checked("course.transition", () =>
        switchCourse(session, s, target.anchor),
      );
    }
    const updated = roster(s.doc);
    const current = updated.find((c) => c.selected)!;
    if (
      current.code !== code ||
      new Set(updated.map((c) => c.code)).size !== keys.size ||
      !updated.every((c) => keys.has(c.code))
    )
      return unexpected("roster.after-switch");
    navigationForm(s, "funcForm", list);
    if (!defaultFilters(s.doc)) complete = false;
    const count = countOnScreen(s.doc);
    let seen = 0;
    do {
      const parsed = await parseAssignmentRows(
        s.doc,
        current,
        seen,
        occurrences,
      );
      if (!parsed.complete) complete = false;
      const room = 1000 - assignments.length;
      if (parsed.assignments.length > room) complete = false;
      assignments.push(...parsed.assignments.slice(0, room));
      seen += parsed.rowCount;
      if (assignments.length >= 1000) break;
      if (
        !count ||
        seen >= count.total ||
        count.pages <= 1 ||
        !parsed.rowCount ||
        !session.remainingRequests
      )
        break;
      const sizes = s.doc
        .getElementById(tableId + "_rppDD")
        ?.querySelectorAll("option");
      const size = Number(
        Array.from(sizes ?? [])
          .find((o) => o.hasAttribute("selected"))
          ?.getAttribute("value") ?? sizes?.[0]?.getAttribute("value"),
      );
      if (
        ![25, 50, 100, 150, 200, 250].includes(size) ||
        parsed.rowCount !== size
      )
        break;
      await checked("page.partial-response", () =>
        nextRows(session, s, seen, size),
      );
    } while (true);
    visited++;
    if (!count || seen !== count.total) complete = false;
    if (assignments.length >= 1000) break;
  }
  return {
    schemaVersion: 1,
    fetchedAt: new Date().toISOString(),
    complete: complete && visited === keys.size,
    assignments,
    totalCount: assignments.length,
  };
}
