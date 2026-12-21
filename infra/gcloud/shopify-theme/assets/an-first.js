(() => {
  "use strict";
  const campaignCopy = {
    business: "Give Mira a list of subscriptions. Find unused seats and prepare a renewal request for your supplier.",
    creators: "Turn an idea into a shot list. Give your team the script, captions and follow-up posts to prepare while you film.",
    automation: "Set a routine for checking orders and drafting replies. Review the exceptions each morning before you send anything.",
    openclaw: "Give an OpenClaw agent a clear job and limits. Manage tools, schedules and activity from one desktop workspace.",
  };
  function record(name, data = {}) {
    try { window.Shopify?.analytics?.publish?.("automnia_" + name, data)?.catch?.(() => {}); } catch {}
  }
  function init(root) {
    if (!root || root.dataset.ready) return;
    root.dataset.ready = "true";
    initScrollReveals(root);
    const get = selector => root.querySelector(selector);
    const pass = get("#on-desktop");
    const work = new URLSearchParams(location.search).get("work");
    const key = Object.prototype.hasOwnProperty.call(campaignCopy, work) ? work : "ecommerce";
    if (campaignCopy[key]) get("[data-brief-copy]").textContent = campaignCopy[key];
    const desktopLink = new URL("/", location.origin);
    desktopLink.searchParams.set("work", key);
    desktopLink.searchParams.set("utm_source", "desktop_handoff");
    desktopLink.searchParams.set("utm_medium", "share");
    get("[data-self]").href = "mailto:?subject=" + encodeURIComponent("Try Automnia on my computer") +
      "&body=" + encodeURIComponent("Explore Automnia on desktop:\n" + desktopLink.href);
    get("[data-link]").hidden = false;
    get("[data-share]").hidden = !navigator.share;
    get(".tilt").addEventListener("click", () => record("desktop_viewed", { task: key }));
    async function copyLink() {
      const fallback = pass.querySelector("input");
      const status = get("[data-pass-status]");
      fallback.hidden = true;
      try {
        await navigator.clipboard.writeText(desktopLink.href);
        status.textContent = "Desktop link copied.";
        record("sample_copied", { task: key, kind: "link" });
      } catch {
        fallback.value = desktopLink.href;
        fallback.hidden = false;
        fallback.focus();
        fallback.select();
        status.textContent = "Copy the selected link.";
      }
    }
    get("[data-link]").onclick = copyLink;
    get("[data-self]").onclick = () => {
      get("[data-pass-status]").textContent = "Send the draft to yourself in your mail app. If it doesn’t open, copy the link.";
      record("handoff_requested", { method: "email", task: key });
    };
    get("[data-share]").onclick = async () => {
      try {
        await navigator.share({ title: "Automnia", url: desktopLink.href });
        record("handoff_requested", { method: "share", task: key });
      } catch (e) {
        if (e.name !== "AbortError") await copyLink();
      }
    };
    function setup() {
      if (location.hash === "#before-install") get("#before-install").open = true;
    }
    setup();
    window.addEventListener("hashchange", setup);
    root.closest(".shopify-section")?.addEventListener("shopify:section:unload", () => window.removeEventListener("hashchange", setup), { once: true });
  }
  function initScrollReveals(root) {
    const targets = [...document.querySelectorAll(
      '.shopify-section h2, .shopify-section .editorial, .shopify-section .film-box, ' +
      '.shopify-section .feature-card, .shopify-section .academy-card, ' +
      '.shopify-section .creator-card, .shopify-section .registry-card, ' +
      '.shopify-section .scenarios, .shopify-section .project, .shopify-section .registry-rail'
    )].filter(target => !root.contains(target) && !target.closest('.registry[aria-labelledby="registry-title"]'));
    if (!targets.length) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion || !('IntersectionObserver' in window)) return;

    const observer = new IntersectionObserver((entries, currentObserver) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add('is-revealed');
        currentObserver.unobserve(entry.target);
      }
    }, { threshold: 0.12, rootMargin: '0px 0px -36px 0px' });

    targets.forEach((target, index) => {
      target.classList.add('scroll-reveal');
      target.style.setProperty('--reveal-delay', `${Math.min(index % 4, 3) * 70}ms`);
      observer.observe(target);
    });
  }
  init(document.querySelector("#hero-banner"));
  document.addEventListener("shopify:section:load", e => init(e.target.querySelector("#hero-banner")));
})();
