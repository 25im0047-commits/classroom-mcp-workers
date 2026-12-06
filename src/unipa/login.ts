import { assertAuthenticated, form, html, text } from "./jsf";
import { UnipaSession } from "./session";
import { UNIPA_PORTAL, UnipaError } from "./types";

export async function loginToPortal(
  session: UnipaSession,
  credentials: { userId: string; password: string },
) {
  let page = await session.request(UNIPA_PORTAL);
  let doc = html(page.body);
  if (/CAPTCHA|ワンタイム|二要素|多要素|認証コード/i.test(text(doc)))
    throw new UnipaError("INTERACTIVE_AUTH_REQUIRED");
  const login = form(doc, "loginForm", page.url);
  const user = doc
    .querySelector('#loginForm input[type="text"][name$=":userId"]')
    ?.getAttribute("name");
  const password = doc
    .querySelector('#loginForm input[type="password"][name$=":password"]')
    ?.getAttribute("name");
  const button = Array.from(
    doc
      .getElementById("loginForm")!
      .querySelectorAll("button,input[type=submit]"),
  ).find((e) => text(e) === "LOGIN" || e.getAttribute("value") === "LOGIN");
  const buttonName = button?.getAttribute("name");
  if (!user || !password || !buttonName) throw new UnipaError("FORMAT_CHANGED");
  login.fields.set(user, credentials.userId);
  login.fields.set(password, credentials.password);
  login.fields.set(buttonName, buttonName);
  page = await session.request(login.action, login.fields);
  doc = html(page.body);
  const menu = doc.getElementById("menuForm");
  if (!menu && /CAPTCHA|ワンタイム|二要素|多要素|認証コード/i.test(text(doc)))
    throw new UnipaError("INTERACTIVE_AUTH_REQUIRED");
  if (
    doc.getElementById("loginForm") ||
    doc.querySelector('input[type="password"]')
  )
    throw new UnipaError("AUTH_REJECTED");
  assertAuthenticated(doc);
  return { page, doc };
}
