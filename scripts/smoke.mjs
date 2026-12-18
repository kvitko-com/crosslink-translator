const mock = process.argv.includes("--mock");
const base = "http://localhost:3000/api/v1/";
for (const path of ["health/ready", "public/active"]) {
  const r = await fetch(base + path);
  const data = await r.json();
  if (
    !r.ok ||
    (path === "public/active" && (data.provider !== (mock ? "mock" : "openai") || !data.worker))
  )
    throw Error("Crosslink Translator stack is not ready");
}
console.log(
  mock
    ? "CI stack ready"
    : "API, PostgreSQL, LiveKit and worker ready. Manage your OpenAI key in Admin.",
);
