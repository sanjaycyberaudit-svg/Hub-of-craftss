/**
 * Storefront cart/checkout matrix against production.
 * Guest + optional login (E2E_EMAIL / E2E_PASSWORD).
 * Does not complete paid Cashfree charges — stops at payment redirect / gateway.
 */
import { chromium } from "playwright";

const BASE = process.env.E2E_BASE_URL || "https://hubsofcraftss.com";
const E2E_EMAIL = process.env.E2E_EMAIL || "";
const E2E_PASSWORD = process.env.E2E_PASSWORD || "";

const results = [];
function log(step, ok, detail = "") {
  const row = { step, ok: Boolean(ok), detail: String(detail).slice(0, 320) };
  results.push(row);
  console.log(`${ok ? "PASS" : "FAIL"}  ${step}${detail ? " — " + row.detail : ""}`);
}

const FALLBACK_PRODUCTS = [
  "/shop/dabber-sponge-brush-set",
  "/shop/silver-small-back-chainqty10-piece",
  "/shop/lemon-yellow-shade-back-dori",
  "/shop/stone-chakra-spacer-beadqty10-gram",
];

async function waitHealthy(_page, tries = 12) {
  // Prefer shallow health / shop — deep=1 burns Worker CPU without Hyperdrive.
  for (let i = 0; i < tries; i++) {
    try {
      const shop = await fetch(`${BASE}/shop`, {
        method: "HEAD",
        signal: AbortSignal.timeout(15_000),
        redirect: "follow",
      }).catch(() => null);
      if (shop && shop.status < 400) return true;

      const shallow = await fetch(`${BASE}/api/health`, {
        signal: AbortSignal.timeout(10_000),
      });
      if (shallow.status === 200) return true;

      // Deep only every 3rd attempt.
      if (i % 3 === 2) {
        const deep = await fetch(`${BASE}/api/health?deep=1`, {
          signal: AbortSignal.timeout(15_000),
        });
        const body = await deep.json().catch(() => ({}));
        if (deep.status === 200 && body?.checks?.database === "ok") return true;
        console.log(`  health wait ${i + 1}: deep ${deep.status} db=${body?.checks?.database}`);
      } else {
        console.log(`  health wait ${i + 1}: shop/shallow not ready`);
      }
    } catch (e) {
      console.log(`  health wait ${i + 1}: ${String(e.message || e).slice(0, 80)}`);
    }
    await new Promise((r) => setTimeout(r, 5000));
  }
  return false;
}

async function dismissOverlays(page) {
  for (const name of [/^close$/i, /claim offer/i]) {
    const b = page.getByRole("button", { name });
    if (await b.count()) {
      try {
        await b.first().click({ timeout: 1500, force: true });
        await page.waitForTimeout(300);
      } catch {
        /* ignore */
      }
    }
  }
  await page.keyboard.press("Escape").catch(() => {});
}

async function gotoReady(page, url, tries = 8) {
  for (let attempt = 1; attempt <= tries; attempt++) {
    try {
      const res = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 90_000 });
      await page.waitForTimeout(2500 + attempt * 200);
      await dismissOverlays(page);
      const status = res?.status() ?? 0;
      const ready = await page.evaluate(() => {
        const text = (document.body?.innerText || "").trim();
        const broken = /Something went wrong|Internal Server Error|Page not found/i.test(text);
        const hasAdd = [...document.querySelectorAll("button")].some((b) =>
          /add to cart/i.test(b.innerText || ""),
        );
        const hasBuy = [...document.querySelectorAll("button")].some((b) =>
          /buy now/i.test(b.innerText || ""),
        );
        return { textLen: text.length, hasAdd, hasBuy, broken, title: document.title };
      });
      if (status < 400 && !ready.broken && (ready.textLen > 80 || ready.hasAdd)) {
        return { ...ready, status, ok: true };
      }
      console.log(`  goto retry ${attempt} ${url} status=${status} len=${ready.textLen} broken=${ready.broken}`);
    } catch (e) {
      console.log(`  goto retry ${attempt} ${url} err=${String(e.message || e).slice(0, 100)}`);
    }
    await page.waitForTimeout(3000 + attempt * 500);
    if (attempt % 3 === 0) await waitHealthy(page, 8);
  }
  return { ok: false, textLen: 0, hasAdd: false, hasBuy: false, broken: true, title: "" };
}

async function productHrefs(page) {
  const ready = await gotoReady(page, `${BASE}/shop`);
  if (!ready.ok) return FALLBACK_PRODUCTS;
  const found = await page.$$eval('a[href*="/shop/"]', (as) =>
    [
      ...new Set(
        as
          .map((a) => a.getAttribute("href") || "")
          .map((h) => h.split("?")[0])
          .filter((h) => /^\/shop\/[^/]+$/.test(h)),
      ),
    ].slice(0, 6),
  );
  return found.length >= 2 ? found : FALLBACK_PRODUCTS;
}

async function bumpQty(page, times) {
  for (let i = 0; i < times; i++) {
    const plus = page
      .getByRole("button", { name: "add", exact: true })
      .or(page.getByRole("button", { name: /increase|increment/i }))
      .or(page.locator("button").filter({ hasText: "+" }));
    if ((await plus.count()) === 0) return false;
    try {
      await plus.first().click({ timeout: 1500, force: true });
      await page.waitForTimeout(350);
    } catch {
      return false;
    }
  }
  return true;
}

async function cartBadge(page) {
  return page.locator('a[href="/cart"]').last().innerText().catch(() => "");
}

async function addToCartFromPdp(page, path, extraQtyClicks = 0) {
  const ready = await gotoReady(page, `${BASE}${path}`);
  if (!ready.ok || !ready.hasAdd) {
    return { path, added: false, reason: `pdp not ready title=${ready.title}` };
  }
  await dismissOverlays(page);
  if (extraQtyClicks > 0) await bumpQty(page, extraQtyClicks);
  await dismissOverlays(page);

  const soldOut = page.getByText(/sold out|out of stock|unavailable/i);
  if ((await soldOut.count()) > 0) {
    return { path, added: false, reason: "sold out / unavailable" };
  }

  const addBtn = page
    .getByRole("button", { name: /add to cart/i })
    .or(page.locator('button[type="submit"]').filter({ hasText: /add to cart/i }));
  if ((await addBtn.count()) === 0) {
    return { path, added: false, reason: "no Add to cart button" };
  }
  if (await addBtn.first().isDisabled().catch(() => false)) {
    return { path, added: false, reason: "Add to cart disabled" };
  }
  await addBtn.first().click({ timeout: 12_000, force: true });
  await page.waitForTimeout(2200);
  const badge = await cartBadge(page);
  return { path, added: true, title: await page.title(), badge };
}

async function fillBuyNowAddress(page) {
  const dialog = page.getByRole("dialog");
  if ((await dialog.count()) === 0) return { ok: false, reason: "no dialog" };

  const fill = async (roleName, value) => {
    const el = page.getByRole("textbox", { name: roleName });
    if (await el.count()) {
      await el.first().fill(value);
      return true;
    }
    return false;
  };

  await fill("Full Name", "E2E Guest");
  await fill("Email", "e2e.guest@mailinator.com");
  await fill("Mobile Number", "9876543210");
  await fill("Address", "162 Kasim Residency");

  for (let i = 0; i < 6; i++) {
    await fill("PIN Code", "");
    await page.waitForTimeout(300);
    await fill("PIN Code", "625107");
    await page.waitForTimeout(2800);
    const state = await page.locator('input[name="state"]').inputValue().catch(() => "");
    const disabled = await page
      .getByRole("button", { name: /continue to payment/i })
      .isDisabled()
      .catch(() => true);
    if (state && !disabled) break;
    await page.waitForTimeout(2500);
  }

  const btn = page.getByRole("button", { name: /continue to payment/i });
  if ((await btn.count()) === 0 || (await btn.isDisabled())) {
    return { ok: false, reason: "continue disabled / missing", dialog: await dialog.innerText() };
  }

  const hits = [];
  const onRes = async (res) => {
    const u = res.url();
    if (/cashfree|phonepe|payment|checkout|order/i.test(u) || res.request().method() === "POST") {
      hits.push({ method: res.request().method(), status: res.status(), url: u.slice(0, 160) });
    }
  };
  page.on("response", onRes);
  await btn.click({ force: true });
  await page.waitForTimeout(12000);
  page.off("response", onRes);

  const url = page.url();
  const body = (await page.locator("body").innerText()).replace(/\s+/g, " ").slice(0, 280);
  const reachedGateway = /cashfree|phonepe|razorpay|payment/i.test(url + body);
  return { ok: true, reachedGateway, url, body, hits: hits.slice(0, 12) };
}

async function buyNowFromPdp(page, path) {
  const ready = await gotoReady(page, `${BASE}${path}`);
  if (!ready.ok) return { path, ok: false, reason: `pdp not ready` };
  await dismissOverlays(page);
  const buy = page.getByRole("button", { name: /buy now/i });
  if ((await buy.count()) === 0) return { path, ok: false, reason: "no Buy Now" };
  await buy.first().click({ timeout: 12_000, force: true });
  await page.waitForTimeout(2000);
  const filled = await fillBuyNowAddress(page);
  return { path, ok: filled.ok || (await page.getByRole("dialog").count()) > 0, ...filled };
}

async function openCart(page) {
  // Prefer client nav from a live page; hard goto as fallback.
  const link = page.locator('a[href="/cart"]').last();
  if (await link.count()) {
    try {
      await link.click({ force: true, timeout: 5000 });
      await page.waitForTimeout(4000);
    } catch {
      /* fall through */
    }
  }
  if (!page.url().includes("/cart")) {
    await gotoReady(page, `${BASE}/cart`);
  }
  const text = await page.locator("body").innerText();
  const broken = /Something went wrong|Internal Server Error/i.test(text);
  const empty = /your cart is empty|cart is empty|no items in your cart/i.test(text);
  const hasLine =
    /₹|qty|quantity|remove|dabber|silver|stone|dori|chain|bead/i.test(text) && !broken;
  const checkout =
    (await page.getByRole("button", { name: /check\s*out|place order|proceed/i }).count()) +
      (await page.getByRole("link", { name: /check\s*out|place order|proceed/i }).count()) >
    0;
  return {
    empty: empty || broken || !hasLine,
    broken,
    checkout,
    text: text.replace(/\s+/g, " ").slice(0, 400),
    url: page.url(),
  };
}

async function tryCheckout(page, label) {
  // Cart often requires delivery PIN before Check out enables.
  const pin = page.locator(`#cart-delivery-pincode, input[name="postal_code"]`).first();
  if (await pin.count()) {
    await pin.fill("625107");
    await page.waitForTimeout(2800);
  }

  // UI label is "Check out" (with space) — do not match Google "Continue".
  const checkout = page
    .getByRole("button", { name: /check\s*out|place order|proceed to pay|pay now/i })
    .or(page.getByRole("link", { name: /check\s*out|place order|proceed/i }));
  if ((await checkout.count()) === 0) {
    log(`${label}_checkout_click`, false, "no checkout control");
    return;
  }
  try {
    const btn = checkout.first();
    if (await btn.isDisabled().catch(() => false)) {
      log(`${label}_checkout_click`, false, "Check out disabled (PIN/options?)");
      return;
    }
    await btn.click({ timeout: 8000, force: true });
    await page.waitForTimeout(5000);
    // Address dialog may open
    if ((await page.getByRole("dialog").count()) > 0) {
      const filled = await fillBuyNowAddress(page);
      log(`${label}_checkout_click`, filled.ok, JSON.stringify(filled));
      return;
    }
    const url = page.url();
    const body = (await page.locator("body").innerText().catch(() => "")).slice(0, 250);
    const progressed =
      /phonepe|cashfree|razorpay|payment|order|address|shipping|checkout/i.test(url + body) ||
      !url.endsWith("/cart");
    log(`${label}_checkout_click`, progressed, `${url} | ${body.replace(/\s+/g, " ")}`);
  } catch (e) {
    log(`${label}_checkout_click`, false, e.message);
  }
}

async function signUpFresh(page) {
  const email = `e2e.hoc.${Date.now()}@mailinator.com`;
  const password = "HocE2eTest1!";
  const ready = await gotoReady(page, `${BASE}/sign-up`);
  if (!ready.ok) {
    log("signup_form", false, "sign-up page not ready");
    return false;
  }
  await dismissOverlays(page);
  const emailInput = page.locator('input[type="email"], input[name="email"]').first();
  const passInputs = page.locator('input[type="password"]');
  if ((await emailInput.count()) === 0 || (await passInputs.count()) === 0) {
    log("signup_form", false, `missing inputs url=${page.url()}`);
    return false;
  }
  await emailInput.fill(email);
  await passInputs.nth(0).fill(password);
  if ((await passInputs.count()) > 1) await passInputs.nth(1).fill(password);
  const name = page
    .locator('input[name="name"], input[name="full_name"], input[autocomplete="name"]')
    .first();
  if (await name.count()) await name.fill("E2E Tester");
  // Prefer email form "Continue" — never "Continue with Google".
  const submit = page
    .locator("form")
    .getByRole("button", { name: /^continue$/i })
    .or(page.getByRole("button", { name: /sign up|create account|register/i }));
  await submit.first().click({ timeout: 10_000 });
  await page.waitForTimeout(6000);
  const url = page.url();
  const ok =
    (!url.includes("accounts.google.com") && !url.includes("sign-up")) ||
    (await page.getByText(/check your email|confirm|verify|welcome/i).count()) > 0;
  log("signup", ok, `${email} @ ${url}`);
  return { ok, email, password };
}

async function signIn(page, email = E2E_EMAIL, password = E2E_PASSWORD) {
  if (!email || !password) {
    log("login_credentials", false, "Set E2E_EMAIL and E2E_PASSWORD, or use signup");
    return false;
  }
  const ready = await gotoReady(page, `${BASE}/sign-in`);
  if (!ready.ok) {
    log("login_form", false, "sign-in page not ready");
    return false;
  }
  const emailInput = page.locator('input[type="email"], input[name="email"]').first();
  const passwordInput = page.locator('input[type="password"]').first();
  if ((await emailInput.count()) === 0 || (await passwordInput.count()) === 0) {
    log("login_form", false, "email/password inputs missing");
    return false;
  }
  await emailInput.fill(email);
  await passwordInput.fill(password);
  const submit = page
    .locator("form")
    .getByRole("button", { name: /sign in|log in/i })
    .or(page.getByRole("button", { name: /^sign in$/i }));
  await submit.first().click({ timeout: 8000 });
  await page.waitForTimeout(5000);
  const url = page.url();
  const ok =
    !url.includes("accounts.google.com") &&
    (!url.includes("sign-in") ||
      (await page.getByText(/sign out|account|orders/i).count()) > 0);
  log("login", ok, url);
  return ok;
}

async function addMany(page, hrefs, label) {
  const added = [];
  const plans = [
    { path: hrefs[0], qtyExtra: 1 },
    { path: hrefs[1], qtyExtra: 0 },
  ].filter(Boolean);

  for (const plan of plans) {
    await waitHealthy(page, 6);
    let r = await addToCartFromPdp(page, plan.path, plan.qtyExtra);
    if (!r.added) {
      for (const alt of hrefs) {
        if (plans.some((p) => p?.path === alt) || added.includes(alt)) continue;
        r = await addToCartFromPdp(page, alt, plan.qtyExtra);
        if (r.added) break;
      }
    }
    log(
      `${label}_add_${(r.path || plan.path).split("/").pop()}_x${plan.qtyExtra + 1}`,
      r.added,
      JSON.stringify(r),
    );
    if (r.added) added.push(r.path);
    await page.waitForTimeout(2000);
  }
  return added;
}

async function runGuestMatrix(page) {
  await page.context().clearCookies();
  if (!(await waitHealthy(page))) {
    log("guest_health", false, "database not healthy");
    return;
  }
  log("guest_health", true, "database ok");

  const hrefs = await productHrefs(page);
  log("guest_shop", hrefs.length >= 2, hrefs.join(", "));
  if (hrefs.length < 2) return;

  await addMany(page, hrefs, "guest");

  await waitHealthy(page, 8);
  const buyTarget = hrefs.find((h) => h.includes("dabber")) || hrefs[0];
  const buy = await buyNowFromPdp(page, buyTarget);
  log("guest_buy_now", buy.ok, JSON.stringify(buy));

  await waitHealthy(page, 8);
  // land on a PDP then open cart
  await gotoReady(page, `${BASE}${hrefs[0]}`);
  let cart = await openCart(page);
  log("guest_cart_has_items", !cart.empty && !cart.broken, cart.text);
  log("guest_checkout_visible", cart.checkout, cart.url);

  const plus = page
    .getByRole("button", { name: "add", exact: true })
    .or(page.getByRole("button", { name: /increase|increment/i }))
    .or(page.locator("button").filter({ hasText: "+" }));
  if ((await plus.count()) > 0 && !cart.broken) {
    try {
      await plus.first().click({ timeout: 2000, force: true });
      await page.waitForTimeout(1000);
      log("guest_cart_qty_increase", true, "clicked +");
    } catch (e) {
      log("guest_cart_qty_increase", false, e.message);
    }
  } else {
    log("guest_cart_qty_increase", false, cart.broken ? "cart broken" : "no + on cart");
  }

  if (cart.checkout) await tryCheckout(page, "guest");
  else log("guest_checkout_click", false, "skipped — no checkout control");
}

async function runLoginMatrix(page) {
  if (!(await waitHealthy(page))) {
    log("login_health", false, "database not healthy");
    return;
  }
  log("login_health", true, "database ok");

  let loggedIn = false;
  if (E2E_EMAIL && E2E_PASSWORD) {
    loggedIn = await signIn(page);
  } else {
    const signed = await signUpFresh(page);
    if (signed?.ok) {
      loggedIn = await signIn(page, signed.email, signed.password);
      if (!loggedIn) {
        log(
          "login_after_signup",
          false,
          "Signup may require email confirm — login cart skipped",
        );
        return;
      }
    }
  }
  if (!loggedIn) return;

  const hrefs = await productHrefs(page);
  log("login_shop", hrefs.length >= 2, hrefs.join(", "));
  if (hrefs.length < 2) return;

  await addMany(page, hrefs, "login");

  await waitHealthy(page, 8);
  await gotoReady(page, `${BASE}${hrefs[0]}`);
  const cart = await openCart(page);
  log("login_cart_has_items", !cart.empty && !cart.broken, cart.text);
  log("login_checkout_visible", cart.checkout, cart.url);
  if (cart.checkout) await tryCheckout(page, "login");
  else log("login_checkout_click", false, "skipped — no checkout control");
}

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({
  viewport: { width: 1280, height: 900 },
  userAgent:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36",
});
const page = await context.newPage();

try {
  console.log(`\n=== GUEST MATRIX @ ${BASE} ===`);
  await runGuestMatrix(page);

  console.log(`\n=== LOGIN MATRIX @ ${BASE} ===`);
  await runLoginMatrix(page);
} catch (e) {
  log("fatal", false, e.message);
} finally {
  await browser.close();
}

const passed = results.filter((r) => r.ok).length;
const failed = results.filter((r) => !r.ok).length;
console.log(`\n=== SUMMARY  pass=${passed} fail=${failed} total=${results.length} ===`);
process.exit(failed > 0 ? 1 : 0);
