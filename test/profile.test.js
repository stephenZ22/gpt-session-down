import assert from "node:assert/strict";
import test from "node:test";
import {
  chatgptDisplayName,
  deepseekDisplayName,
  geminiAppPath,
  geminiDisplayName,
  geminiNameFromDocument,
} from "../extension/lib/profile.js";

test("chatgpt display name prefers the account name and never the token", () => {
  const session = {
    accessToken: "sekret-token-value",
    user: { name: "张三", email: "zhang@example.com" },
  };
  assert.equal(chatgptDisplayName(session), "张三");
  assert.equal(chatgptDisplayName({
    accessToken: "sekret-token-value",
    user: { email: "zhang.san@example.com" },
  }), "zhang.san");
  assert.equal(chatgptDisplayName({ accessToken: "sekret-token-value" }), "");
});

test("deepseek display name uses a nickname, then the mailbox name, and skips secrets", () => {
  assert.equal(deepseekDisplayName({
    code: 0,
    data: {
      biz_code: 0,
      biz_data: {
        token: "deepseek-secret-token",
        nickname: "艾达",
        email: "ada@example.com",
        mobile_number: "13800001111",
      },
    },
  }), "艾达");
  const fallback = deepseekDisplayName({
    data: { biz_data: { token: "deepseek-secret-token", email: "ada@example.com", mobile_number: "13800001111" } },
  });
  assert.equal(fallback, "ada");
  assert.equal(fallback.includes("deepseek-secret-token"), false);
  assert.equal(fallback.includes("13800001111"), false);
  assert.equal(deepseekDisplayName({ data: { biz_data: { token: "only-token" } } }), "");
});

test("gemini display name follows the active account", () => {
  const html = `
    <a aria-label="Google Account: Other Person (other@gmail.com)"></a>
    <button aria-label="Google 账号：李四 (active@gmail.com)"></button>
    <script>WIZ_global_data = {"SNlM0e":"at-token","oPEP7c":"active@gmail.com"};</script>
  `;
  assert.equal(geminiDisplayName(html), "李四");
  assert.equal(geminiDisplayName(`<script>WIZ_global_data = {"oPEP7c":"active.user@gmail.com"};</script>`), "active.user");
  assert.equal(geminiNameFromDocument({
    querySelectorAll() {
      return [{ getAttribute: () => "Google Account: Ada Lovelace (ada@example.com)" }];
    },
  }), "Ada Lovelace");
  assert.equal(geminiAppPath("/u/2/app/chat"), "/u/2/app");
  assert.equal(geminiAppPath("/app"), "/app");
});
