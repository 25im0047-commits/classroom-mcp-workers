// Structural fixtures with invented course codes, form states and course work.
export const paths = {
  portal: "/uprx/up/bs/bsa001/Bsa00101.xhtml",
  profile: "/uprx/up/jg/jga001/Jga00101.xhtml",
  list: "/uprx/up/jg/jga005/Jga00501.xhtml",
};
export const state =
  '<input type="hidden" name="javax.faces.ViewState" value="test-state">';
function commandLink(id, content, title = "") {
  return `<a id="${id}" title="${title}" onclick="syncTransition(this);;PrimeFaces.addSubmitParam('funcForm',{'${id}':'${id}'}).submit('funcForm');return false;">${content}</a>`;
}
export function menuLink(path, id, content, title = "") {
  return `<form id="funcForm" action="${path}">${state}${commandLink(id, content, title)}</form>`;
}
const profileTitle = "クラスプロファイルトップ画面を表示します。";
// Both copies are present in the server response, even when only the day tab is visible.
// Keep the hidden copy first so a first-match implementation fails the regression.
export const profileEntry = `<form id="funcForm" action="${paths.portal}">${state}
<ul><li role="tab"><a href="#funcForm:day">日表示</a></li><li role="tab"><a href="#funcForm:classes">履修授業</a></li></ul>
<div id="funcForm:classes" role="tabpanel" aria-hidden="true" class="ui-helper-hidden">${commandLink("funcForm:j_idt22", "", profileTitle)}</div>
<div id="funcForm:day" role="tabpanel" aria-hidden="false">${commandLink("funcForm:j_idt21", "", profileTitle)}</div></form>`;
export const listEntry = menuLink(
  paths.profile,
  "funcForm:j_idt41:0:j_idt42",
  '<span class="inlineBlock">課題提出</span><br><span class="inlineBlock menuEng">Task submission</span><span>残り1／2件</span>',
);

function course(code, active, n) {
  const base = `funcLeftForm:j_idt10:${n}:j_idt22:0:j_idt`;
  return `<div class="classList"><div class="${active ? "targetClass" : ""}"><a id="${base}23" onclick="PrimeFaces.ab({s:&quot;${base}23&quot;,g:false,onco:function(xhr,status,args){$('.jy_14${code}').click();;}});return false;">科目${n}</a><button id="${base}24" type="button" class="dispNone jy_14${code}" onclick="confirmIfModified($(this).next());;"></button><script id="${base}24_s" type="text/javascript">PrimeFaces.cw("CommandButton","fixture",{id:"${base}24"});</script><button type="submit" name="${base}25" id="${base}25" class="dispNone">非表示</button><script id="${base}25_s" type="text/javascript">PrimeFaces.cw("CommandButton","fixture",{id:"${base}25"});</script><button type="submit" onclick="FORBIDDEN_SYLLABUS">シラバス</button>(${code})</div></div>`;
}
export const tableId = "funcForm:gakKdiTstList";
export const headers = [
  "課題名",
  "課題提出開始日時",
  "課題提出終了日時",
  "ステータス",
  "未提出",
  "提出日時",
  "最終提出者",
];
export function assignmentRow(i, submitted = false) {
  const cells = [
    `<a onclick="FORBIDDEN_DETAIL">練習${i}</a>`,
    "2025/12/05(金) 15:30",
    "2025/12/08(月) 19:00",
    "受付終了",
    submitted ? "" : "○",
    submitted ? "2025/12/06(土) 11:06" : "",
    "非公開テスト名",
  ];
  return `<tr data-ri="${i}">${cells.map((v) => `<td>${v}</td>`).join("")}</tr>`;
}
export function assignmentPage(
  active = 0,
  total = 2,
  body = assignmentRow(0) + assignmentRow(1, true),
) {
  const filters =
    ["kdiGrpSerch_input", "uketsukeJokyoCd_input"]
      .map(
        (n) =>
          `<select id="funcForm:${n}"><option>すべて対象</option></select>`,
      )
      .join("") +
    '<input id="funcForm:kdiNameSerch">' +
    ["tstNo", "tstOk", "gakKknnZmNo", "gakKknnZmOk", "inCorsFlg", "outCorsFlg"]
      .map((n) => `<input type="checkbox" id="funcForm:${n}_input">`)
      .join("");
  return `<html><form id="funcLeftForm" action="${paths.list}">${state}<div id="funcLeftForm:j_id1"><input type="hidden" name="rx-token" value="synthetic-old"></div>${course("ABC1", active === 0, 0)}${course("DEF2", active === 1, 1)}</form><form id="funcForm" action="${paths.list}">${state}${filters}<div id="${tableId}"><table><thead><tr>${headers.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody id="${tableId}_data">${body}</tbody></table><span class="ui-paginator-current">${total}件　(1 / ${Math.max(1, Math.ceil(total / 25))})</span><select id="${tableId}_rppDD"><option selected value="25">25</option></select></div></form></html>`;
}
export const zeroRow = '<tr><td colspan="7">対象データがありません。</td></tr>';
