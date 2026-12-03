import { buildApp } from "./app.js";

const port = Number(process.env.PORT ?? 3001);
const app = buildApp();
app.listen({ port, host: "0.0.0.0" }).then(() => {
  console.log(`server listening on http://localhost:${port}`);
});
