// Puente entre el panel y OpenReply. El workflow lo copia dentro del código de OpenReply y lo corre ahí.
// Los logs son públicos: solo cantidades.
import { readFile } from "node:fs/promises";
import { load, mutate } from "./panel-datos.mjs";
import { rellenar, huella } from "./lib-bot.mjs";

const say = (line: string) => process.stdout.write(`${line}\n`);
console.log = console.info = console.warn = console.error = () => {};

const CUENTA = (process.env.MOTOR_OPENREPLY ?? "").toLowerCase();
const DRY = process.env.DRY_RUN === "1";
const ID = "panel";

/* Recursos del panel -> campañas de OpenReply */
const lineas = (t: unknown) => String(t ?? "").split("\n").map((x) => x.trim()).filter(Boolean);

function campanas(data: any) {
  const auto = data.config?.auto ?? {};
  const prendido = auto.cuentas && CUENTA in auto.cuentas ? !!auto.cuentas[CUENTA] : !!auto.activo;
  if (!prendido) return [];
  return Object.entries<any>(data.recursos ?? {}).flatMap(([id, r]) => {
    if (r.estado !== "Activo" || !r.palabra || !r.dm) return [];
    if (String(r.cuenta ?? "ramaruiz.ads").toLowerCase() !== CUENTA) return [];
    const dm = rellenar(r.dm, [], "");
    if (dm === null || /\[LINK\]/i.test(r.dm)) return [];
    const post = String(r.post ?? "");
    if (post && !post.startsWith("post:ig-")) return [];
    return [{
      id: `${ID}-${id}`,
      recurso: id,
      name: String(r.nombre ?? id),
      postId: post ? post.slice("post:ig-".length) : null,
      matchAnyPost: !post,
      keywords: String(r.palabra).split(/[,\n]/).map((x) => x.trim()).filter(Boolean),
      dmMessage: [lineas(r.saludos)[0], dm, r.pregunta].filter(Boolean).join("\n\n"),
      publicReplyMessages: lineas(r.respuesta),
    }];
  });
}

async function main() {
  if (!CUENTA) throw new Error("Falta MOTOR_OPENREPLY");
  const data: any = DRY
    ? JSON.parse(await readFile(process.env.PANEL_DATA_FILE!, "utf8"))
    : (await load()).data;
  const lista = campanas(data);
  say(`Campañas del panel: ${lista.length}`);
  if (DRY) return;

  const { prisma } = await import("@/lib/db/client");
  const { encryptToken } = await import("@/lib/meta/oauth");

  await prisma.automation.updateMany({
    where: { workspaceId: ID, id: { notIn: lista.map((c) => c.id) } },
    data: { isActive: false },
  });
  if (!lista.length) return;

  const version = process.env.META_GRAPH_API_VERSION ?? "v25.0";
  const res = await fetch(`https://graph.facebook.com/${version}/me/accounts?` + new URLSearchParams({
    fields: "access_token,instagram_business_account{id,username}",
    access_token: process.env.META_TOKEN!,
  }));
  if (!res.ok) throw new Error(`Meta HTTP ${res.status}`);
  const page = ((await res.json()) as any).data.find(
    (p: any) => p.instagram_business_account?.username?.toLowerCase() === CUENTA
  );
  if (!page) throw new Error("No encontré la página de la cuenta");
  const ig = page.instagram_business_account;

  await prisma.user.upsert({ where: { id: ID }, update: {}, create: { id: ID } });
  await prisma.workspace.upsert({ where: { id: ID }, update: {}, create: { id: ID, name: "Panel", ownerId: ID } });
  const cuentaData = { username: ig.username, metaLogin: "UNIFIED" as const, accessToken: encryptToken(page.access_token) };
  const account = await prisma.instagramAccount.upsert({
    where: { instagramId: ig.id },
    update: cuentaData,
    create: { ...cuentaData, instagramId: ig.id, workspaceId: ID },
  });
  for (const { id, recurso, ...c } of lista) {
    const fields = { ...c, instagramAccountId: account.id, publicReplyEnabled: c.publicReplyMessages.length > 0, isActive: true };
    await prisma.automation.upsert({ where: { id }, update: fields, create: { ...fields, id, workspaceId: ID } });
  }

  const { reconcileComments } = await import("@/lib/polling/comment-reconciler");
  const { createDMWorker } = await import("@/lib/queue/dm-worker");
  const { getDMQueue } = await import("@/lib/queue/client");
  const desde = new Date();
  await reconcileComments();
  const worker = createDMWorker();
  const limite = Date.now() + 3 * 60_000;
  let pendientes: number;
  do {
    await new Promise((r) => setTimeout(r, 2000));
    const n = await getDMQueue().getJobCounts("waiting", "active", "prioritized");
    pendientes = Object.values(n).reduce((a, b) => a + b, 0);
  } while (pendientes > 0 && Date.now() < limite);
  await worker.close();

  // Lo enviado vuelve al panel: contadores, leads y comentarios atendidos.
  const enviados = await prisma.dmLog.findMany({
    where: { workspaceId: ID, status: "SENT", updatedAt: { gte: desde } },
  });
  say(`DMs enviados: ${enviados.length}`);
  if (!enviados.length) return;
  const fecha = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
  await mutate((d: any) => {
    for (const log of enviados) {
      const recurso = log.automationId.slice(ID.length + 1);
      const r = d.recursos?.[recurso];
      if (!r || (d.atendidos ||= {})[log.commentId]) continue;
      d.atendidos[log.commentId] = { recurso, estado: "entregado", user: log.commenterName ?? "", ts: Date.now() };
      r.comentarios = (r.comentarios ?? 0) + 1;
      r.enviados = (r.enviados ?? 0) + 1;
      const leadId = "bot-" + huella(CUENTA + ":" + log.commenterId);
      const prev = (d.leads ||= {})[leadId] ?? {};
      const usuario = log.commenterName ? "@" + log.commenterName : prev.usuario ?? "";
      d.leads[leadId] = {
        ...prev, cuenta: CUENTA, usuario,
        nombre: prev.nombre || usuario || "Contacto de Instagram",
        fecha: prev.fecha || fecha, origen: prev.origen || "rec:" + recurso,
        etapa: prev.etapa || "nuevo", creado: prev.creado || Date.now(),
        notas: [prev.notas, `${fecha} openreply: comentó (${r.nombre || recurso})`].filter(Boolean).join("\n"),
      };
    }
  });
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    say(`Falló: ${e instanceof Error ? e.message.split("\n")[0].slice(0, 120) : "desconocido"}`);
    process.exit(1);
  });
