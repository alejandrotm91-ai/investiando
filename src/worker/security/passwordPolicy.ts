// Contraseñas (siguiendo NIST SP 800-63B: longitud y contraseñas filtradas, sin reglas de "una
// mayúscula y un símbolo"): de 8 a 128 caracteres, que no sea el propio correo y que no aparezca en
// filtraciones conocidas (Have I Been Pwned por k-anonimato: solo se envían los 5 primeros caracteres
// del SHA-1; con Add-Padding la respuesta no delata cuántos hay). Si HIBP no responde se deja pasar.

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

async function sha1Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
}

/** Veces que aparece la contraseña en filtraciones (0 si no aparece o si HIBP no responde). */
export async function pwnedCount(password: string): Promise<number> {
  try {
    const hash = await sha1Hex(password);
    const res = await fetch(`https://api.pwnedpasswords.com/range/${hash.slice(0, 5)}`, {
      headers: { "Add-Padding": "true", "User-Agent": "investiando.app" },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return 0;
    const suffix = hash.slice(5);
    for (const line of (await res.text()).split("\n")) {
      const [s, n] = line.trim().split(":");
      if (s === suffix) return Number(n) || 0; // las líneas de relleno llevan 0
    }
    return 0;
  } catch {
    return 0;
  }
}

/** Motivo para rechazar la contraseña, o null si vale. */
export async function passwordRejection(password: string, email?: string): Promise<string | null> {
  if (password.length < PASSWORD_MIN) return `La contraseña debe tener al menos ${PASSWORD_MIN} caracteres.`;
  if (password.length > PASSWORD_MAX) return `La contraseña no puede tener más de ${PASSWORD_MAX} caracteres.`;
  const lower = password.toLowerCase();
  const local = (email || "").split("@")[0].toLowerCase();
  if (email && (lower === email.toLowerCase() || (local.length >= 4 && lower.includes(local)))) {
    return "La contraseña no puede contener tu correo electrónico.";
  }
  if (new Set(password).size < 3) return "La contraseña es demasiado simple: usa caracteres variados.";
  if ((await pwnedCount(password)) > 0) {
    return "Esa contraseña aparece en filtraciones de datos conocidas y es fácil de adivinar. Elige otra (una frase de varias palabras funciona bien).";
  }
  return null;
}
