import { attempt, codeOf } from "./shared/host";
import { all, readKv, update } from "./shared/store";
import {
  type ActivationSent,
  type CustomerRow,
  type EmailTexts,
  type IntegrationRow,
  ok,
  type Result,
  refuse,
} from "./shared/types";

const noAccount = () =>
  refuse(
    "customer_not_found",
    "provider",
    "This customer has no account to activate.",
  );
const staffAccount = () =>
  refuse(
    "staff_account",
    "provider",
    "This account belongs to your staff, so no link opens it from here.",
  );
const activated = () =>
  refuse(
    "customer_activated",
    "billing",
    "The customer already chose a password. They can sign in, or ask for a new one there.",
  );
const later = () =>
  refuse(
    "unavailable",
    "deplo",
    "The activation link could not be made. Try again.",
    { retryAfter: 5 },
  );
const notSent = () =>
  refuse(
    "email_not_sent",
    "provider",
    "The activation email did not leave. Check the outgoing email settings, then send the link again.",
  );

/** What the email calls the thing they bought: the newest one that is not over. */
async function serviceName(customerId: string): Promise<string> {
  const services = await all(
    "services",
    { customer_id: customerId },
    {
      columns: ["product_name", "state"],
      orderBy: [{ column: "created_at", direction: "desc" }],
    },
  );
  const live = services.find(
    (s) => !["closing", "deleted", "failed"].includes(s.state),
  );
  return (live ?? services[0])?.product_name ?? "";
}

/**
 * A new link: the one before stops working. It is only in the answer, or in the email.
 * `activation_expires_at` stays null while the customer has no link that works.
 */
export async function sendActivation(
  customer: CustomerRow,
  integration: IntegrationRow,
): Promise<Result<ActivationSent>> {
  const userId = customer.user_id;
  if (!userId) return noAccount();
  // The link exists by now: a row that cannot be written must not lose it.
  const note = (set: Partial<CustomerRow>) =>
    update("customers", { id: customer.id }, set).catch((e: unknown) =>
      console.error(`activation: ${codeOf(e)}`),
    );

  const look = async () => {
    const read = await attempt("users.read", { userId });
    if (read.code !== undefined) return later();
    if (!read.value) return noAccount();
    if (read.value.staff) return staffAccount();
    if (!read.value.activated) return ok(read.value);
    if (!customer.activated) await note({ activated: true });
    return activated();
  };
  const found = await look();
  if (!found.ok) return found;
  const user = found.value;

  const byBilling = integration.activation_by === "billing";
  const locale = user.locale ?? customer.locale ?? "en";
  const texts = byBilling ? null : (await readKv("email.texts"))?.[locale];
  // A text without the link would leave the customer outside.
  const own = texts?.text.includes("{link}") ? texts : null;
  const send = !byBilling && !own;

  const made = await attempt("users.activation_link", { userId, send });
  if (made.code !== undefined) {
    if (made.code === "RATE_LIMITED") return later();
    // Deplo has one code for many reasons: the account as it is now says which.
    const now = await look();
    if (!now.ok) return now;
    if (!send) return later();
    await note({ activation_expires_at: null });
    return notSent();
  }
  const url = "url" in made.value ? made.value.url : null;
  const expires_at = made.value.expiresAt;

  if (own) {
    const values: Record<string, string> = {
      link: url!,
      name: customer.name,
      service: await serviceName(customer.id),
    };
    const fill = (text: string, names: RegExp) =>
      text.replace(names, (_, name: string) => values[name]);
    const subject = own.subject.trim() || defaultTexts()[locale].subject;
    const sent = await attempt("email.send", {
      to: user.email,
      subject: fill(subject, /\{(name|service)\}/g)
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 200),
      text: fill(own.text, /\{(link|name|service)\}/g),
    });
    if (sent.code !== undefined) {
      await note({ activation_expires_at: null });
      return notSent();
    }
  }
  await note({ activation_expires_at: expires_at });
  return ok({
    sent_by: integration.activation_by,
    url: byBilling ? url : null,
    expires_at,
  });
}

/** What the Email page starts from. */
export const defaultTexts = (): EmailTexts => ({
  en: {
    subject: "Choose your password",
    text: "Hi {name},\n\nYour service {service} is ready. Open this link to choose a password and sign in:\n\n{link}\n\nThe link lasts 7 days and works only once. If it stops working, ask for a new one.",
  },
  it: {
    subject: "Scegli la tua password",
    text: "Ciao {name},\n\nIl tuo servizio {service} è pronto. Apri questo link per scegliere una password e accedere:\n\n{link}\n\nIl link dura 7 giorni e funziona una sola volta. Se smette di funzionare, chiedine uno nuovo.",
  },
  es: {
    subject: "Elige tu contraseña",
    text: "Hola, {name}:\n\nTu servicio {service} está listo. Abre este enlace para elegir una contraseña e iniciar sesión:\n\n{link}\n\nEl enlace dura 7 días y solo funciona una vez. Si deja de funcionar, pide uno nuevo.",
  },
  de: {
    subject: "Wähle dein Passwort",
    text: "Hallo {name},\n\ndein Dienst {service} ist bereit. Öffne diesen Link, um ein Passwort zu wählen und dich anzumelden:\n\n{link}\n\nDer Link gilt 7 Tage und nur einmal. Wenn er nicht mehr funktioniert, bitte um einen neuen.",
  },
  fr: {
    subject: "Choisissez votre mot de passe",
    text: "Bonjour {name},\n\nVotre service {service} est prêt. Ouvrez ce lien pour choisir un mot de passe et vous connecter\u00a0:\n\n{link}\n\nLe lien dure 7 jours et ne fonctionne qu'une fois. S'il ne fonctionne plus, demandez-en un nouveau.",
  },
  "pt-BR": {
    subject: "Escolha sua senha",
    text: "Olá, {name}!\n\nSeu serviço {service} está pronto. Abra este link para escolher uma senha e entrar:\n\n{link}\n\nO link dura 7 dias e funciona só uma vez. Se ele parar de funcionar, peça um novo.",
  },
});
