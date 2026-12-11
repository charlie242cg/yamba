import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { signatureHmacHexValide } from "../../apps/web/lib/secret";

const corps = '{"event":"message.received","message":{"id":"m1"}}';
const sig = (c: string, secret: string) => createHmac("sha256", secret).update(c, "utf8").digest("hex");

describe("signature des notifications Zernio (HMAC-SHA256 du corps brut, hexadécimal)", () => {
  it("accepte la bonne signature, quelle que soit la casse ou les espaces autour", () => {
    expect(signatureHmacHexValide(corps, sig(corps, "whsec_demo"), "whsec_demo")).toBe(true);
    expect(signatureHmacHexValide(corps, ` ${sig(corps, "whsec_demo").toUpperCase()} `, "whsec_demo")).toBe(true);
  });

  it("refuse : absente, vide, mauvais secret, corps modifié, corps re-sérialisé, longueur différente", () => {
    const bonne = sig(corps, "whsec_demo");
    expect(signatureHmacHexValide(corps, null, "whsec_demo")).toBe(false);
    expect(signatureHmacHexValide(corps, "", "whsec_demo")).toBe(false);
    expect(signatureHmacHexValide(corps, bonne, "autre_secret")).toBe(false);
    expect(signatureHmacHexValide(corps + " ", bonne, "whsec_demo")).toBe(false);
    // Le JSON re-sérialisé (espaces ajoutés) n'a plus la même signature : il faut vérifier le corps brut.
    expect(signatureHmacHexValide(JSON.stringify(JSON.parse(corps), null, 1), bonne, "whsec_demo")).toBe(false);
    expect(signatureHmacHexValide(corps, bonne.slice(0, -2), "whsec_demo")).toBe(false);
    expect(signatureHmacHexValide(corps, bonne, "")).toBe(false);
  });
});
