import { signIn } from "./staff.ts";
import { test, expect } from "@playwright/test";
import { strToU8, zipSync } from "fflate";
test("imports DOCX notes with mixed references without storing a draft or starting a trial", async ({
  page,
}) => {
  const v = await (await page.request.get("/api/v1/public/active")).json();
  test.skip(v.provider !== "openai" || !["idle", "ended"].includes(v.state), "For live standby only");
  await page.goto("/prepare/");
  await signIn(page);
  await expect(page.locator(".docPick")).toBeVisible();
  const saved: string[] = [];
  page.on("request", (r) => {
    if (r.method() !== "GET" && !new URL(r.url()).pathname.endsWith("/passages")) saved.push(r.url());
  });
  const xml =
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Psalm 23:1–3 NASB 1995</w:t></w:r></w:p><w:p><w:r><w:t>John </w:t></w:r><w:r><w:t>3:16 (ESV)</w:t></w:r></w:p><w:p><w:r><w:t>Study notes</w:t></w:r></w:p></w:body></w:document>';
  await page.getByLabel("Sermon document", { exact: true }).setInputFiles({
    name: "20261213 The Good Shepherd.docx",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    buffer: Buffer.from(
      zipSync({ "word/document.xml": strToU8(xml), "word/comments.xml": strToU8("PRIVATE") }),
    ),
  });
  await expect(page.getByLabel("Sermon title (optional)")).toHaveValue("The Good Shepherd");
  await expect(page.getByLabel("Service date")).toHaveValue("2026-12-13");
  await expect(page.getByLabel("Edition 2")).toHaveValue("ESV");
  await page.getByText("Review or edit text", { exact: true }).click();
  const text = page.getByPlaceholder("Paste the sermon or just the main points…");
  await expect(text).toHaveValue(/Study notes/);
  await expect(text).not.toHaveValue(/PRIVATE/);
  await expect(page.getByRole("button", { name: "Save sermon" })).toBeEnabled();
  await page.locator("summary").filter({ hasText: "Scripture readings" }).click();
  await expect(page.getByText("Псалом 22:1–3")).toBeVisible();
  expect(saved).toHaveLength(0);
});
