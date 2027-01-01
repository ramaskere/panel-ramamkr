// Conecta una cuenta a OpenReply con el token que ya usa el panel. Se corre una vez, a mano.
// Los logs son públicos: nunca nombres, IDs ni tokens.
import { prisma } from "@/lib/db/client";
import { encryptToken } from "@/lib/meta/oauth";
import { subscribeInstagramAccountToWebhooks } from "@/lib/meta/client";

const say = (line: string) => process.stdout.write(`${line}\n`);
console.log = console.info = console.warn = console.error = () => {};

async function main() {
  const cuenta = (process.env.CUENTA ?? "").toLowerCase();
  const version = process.env.META_GRAPH_API_VERSION ?? "v25.0";
  const G = `https://graph.facebook.com/${version}`;

  // El espacio de quien ya entró al panel de OpenReply.
  const spaces = await prisma.workspace.findMany({ where: { owner: { email: { not: null } } } });
  if (spaces.length !== 1) throw new Error(`Espacios con usuario: ${spaces.length} (se esperaba 1)`);

  const res = await fetch(`${G}/me/accounts?` + new URLSearchParams({
    fields: "access_token,instagram_business_account{id,username}",
    access_token: process.env.META_TOKEN!,
  }));
  if (!res.ok) throw new Error(`Meta HTTP ${res.status}`);
  const page = ((await res.json()) as any).data.find(
    (p: any) => p.instagram_business_account?.username?.toLowerCase() === cuenta
  );
  if (!page) throw new Error("No encontré la página de la cuenta");
  const ig = page.instagram_business_account;

  const data = {
    workspaceId: spaces[0].id,
    username: ig.username,
    metaLogin: "UNIFIED" as const,
    accessToken: encryptToken(page.access_token),
  };
  await prisma.instagramAccount.upsert({
    where: { instagramId: ig.id },
    update: data,
    create: { ...data, instagramId: ig.id },
  });
  say("Cuenta conectada");

  // Pedirle a Meta que mande los avisos: primero como lo hace OpenReply, si no, por la página.
  let ok = await subscribeInstagramAccountToWebhooks(ig.id, page.access_token)
    .then((r) => r.success)
    .catch(() => false);
  if (!ok) {
    const r = await fetch(`${G}/${page.id}/subscribed_apps`, {
      method: "POST",
      body: new URLSearchParams({ subscribed_fields: "messages,messaging_postbacks,feed", access_token: page.access_token }),
    });
    const body = (await r.json()) as any;
    ok = Boolean(body.success);
    if (!ok) say(`Suscripción rechazada: código ${body.error?.code ?? r.status}`);
  }
  await prisma.instagramAccount.update({ where: { instagramId: ig.id }, data: { webhookSubscribed: ok } });
  say(ok ? "Avisos suscriptos" : "Avisos sin suscribir");
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    say(`Falló: ${e instanceof Error ? e.message.split("\n")[0].slice(0, 120) : "desconocido"}`);
    process.exit(1);
  });
