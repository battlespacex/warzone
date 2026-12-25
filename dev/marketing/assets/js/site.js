import '../../../assets/css/root.css';
import '../../../assets/fonts/stratops/style.css';
import '../css/site.css';
// import './icon-fallback.js';
import '../css/pages.css';
import '../css/stratops-illustration.css';
import './stratops-illustration.js';
import './contact.js';
import './legacy-anchors.js';
import './newsletter-dialog.js';
import './reference-navigation.js';
import './footer-navigation.js';
import { startStratOpsAudience } from '../../../assets/js/stratops-audience.js';

startStratOpsAudience("marketing");
if (STRATOPS_ACCOUNTS_PUBLIC) {
  void import('../../../assets/js/stratops-account.js').then(({ bindStratOpsAccount }) => bindStratOpsAccount()).catch(() => {});
}

/* StratOps public marketing interactions.
   No dependencies. This file does not touch the operational globe or its trackers. */
(() => {
  "use strict";

  const root = document.documentElement;
  root.classList.add("has-js");
  if (document.body.classList.contains("page-partners")) document.querySelector(".footer-collaboration")?.remove();
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const header = document.getElementById("site-header");
  const progressBar = document.getElementById("reading-progress-bar");
  const menuButton = document.querySelector(".mobile-menu-button");
  const navigation = document.getElementById("site-navigation");
  const year = document.getElementById("footer-year");
  if (year) year.textContent = String(new Date().getFullYear());

  // Scroll progress + sticky header + lightweight parallax using transforms.
  // Avoid background-attachment: fixed (unreliable on iOS Safari).
  const parallaxItems = Array.from(document.querySelectorAll("[data-parallax]"));
  let framePending = false;

  function renderScrollState() {
    framePending = false;
    const scrollY = window.scrollY || root.scrollTop || 0;
    const travel = Math.max(1, root.scrollHeight - window.innerHeight);
    const percent = Math.max(0, Math.min(100, (scrollY / travel) * 100));

    if (header) header.classList.toggle("is-scrolled", scrollY > 55);
    if (progressBar) progressBar.style.width = percent.toFixed(2) + "%";

    if (reducedMotion.matches || root.classList.contains("motion-paused")) return;
    for (const item of parallaxItems) {
      const rect = item.getBoundingClientRect();
      if (rect.bottom < -120 || rect.top > window.innerHeight + 120) continue;
      const depth = Number(item.dataset.depth) || 0.08;
      const distanceFromCenter = rect.top + rect.height / 2 - window.innerHeight / 2;
      const amount = Math.max(-85, Math.min(85, -distanceFromCenter * depth));
      item.style.setProperty("--parallax-y", amount.toFixed(2) + "px");
    }
  }

  function requestScrollRender() {
    if (!framePending) {
      framePending = true;
      window.requestAnimationFrame(renderScrollState);
    }
  }
  window.addEventListener("scroll", requestScrollRender, { passive: true });
  window.addEventListener("resize", requestScrollRender, { passive: true });
  requestScrollRender();

  const mobileEntry = matchMedia('(max-width: 980px)');
  function launchPlatform(event) {
    const link = event.target.closest('a[data-portal-launch]');
    if (!link || event.defaultPrevented) return;
    if (mobileEntry.matches) {
      event.preventDefault();
      return;
    }
    const portal = new URL(link.href);
    if (portal.origin !== 'https://app.stratops.space' || location.origin !== 'https://stratops.space') return;

    event.preventDefault();
    const form = document.createElement('form');
    form.method = 'POST';
    form.action = new URL('/', portal).href;
    form.target = '_blank';
    form.rel = 'noopener';
    form.hidden = true;
    document.body.append(form);
    form.submit();
    form.remove();
  }
  document.addEventListener('click', launchPlatform);
  document.addEventListener('auxclick', event => {
    if (event.button === 1) launchPlatform(event);
  });
  document.querySelectorAll('.technology-source-logo[data-logo-url]').forEach(box => {
    const url = box.dataset.logoUrl.trim();
    if (!url) return;
    const image = new Image();
    image.alt = box.dataset.logoAlt || '';
    image.onload = () => box.replaceChildren(image);
    image.src = url;
  });

  // Mobile navigation and native-feeling smooth in-page anchor navigation.
  function closeMenu() {
    if (!header || !menuButton) return;
    header.classList.remove("is-open");
    menuButton.setAttribute("aria-expanded", "false");
    menuButton.setAttribute("aria-label", "Open navigation");
  }
  if (menuButton && header && navigation) {
    // Normalize legacy SVG buttons and current six-span buttons on every marketing page.
    if (menuButton.querySelectorAll(':scope > span').length !== 6) {
      const segments = Array.from({ length: 6 }, () => {
        const span = document.createElement('span');
        span.setAttribute('aria-hidden', 'true');
        return span;
      });
      menuButton.replaceChildren(...segments);
    }
    menuButton.addEventListener("click", () => {
      const opening = !header.classList.contains("is-open");
      header.classList.toggle("is-open", opening);
      menuButton.setAttribute("aria-expanded", String(opening));
      menuButton.setAttribute("aria-label", opening ? "Close navigation" : "Open navigation");
    });
    navigation.addEventListener("click", (event) => {
      if (event.target.closest("a")) closeMenu();
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && header.classList.contains("is-open")) {
        closeMenu();
        menuButton.focus();
      }
    });
    document.addEventListener("pointerdown", (event) => {
      if (header.classList.contains("is-open") && !header.contains(event.target)) closeMenu();
    });
  }

  document.querySelectorAll('a[href^="#"]').forEach((anchor) => {
    anchor.addEventListener("click", (event) => {
      const selector = anchor.getAttribute("href");
      if (!selector || selector === "#") return;
      const target = document.getElementById(selector.slice(1));
      if (!target) return;
      event.preventDefault();
      closeMenu();
      target.scrollIntoView({ behavior: reducedMotion.matches ? "auto" : "smooth", block: "start" });
      if (window.history && history.replaceState) history.replaceState(null, "", selector);
      if (selector === "#main") target.focus({ preventScroll: true });
    });
  });

  // Reversible, viewport-driven motion. Observe stable layout boxes; never intercept scrolling.
  const revealNodes = [...document.querySelectorAll('main [data-reveal]')];
  let revealObserver;
  const showEverything = () => revealNodes.forEach(node => node.classList.add('is-visible'));
  function syncReveals() {
    revealObserver?.disconnect();
    root.classList.remove('reveal-motion');
    if (reducedMotion.matches || root.classList.contains('motion-paused') || !('IntersectionObserver' in window)) {
      showEverything();
      return;
    }
    const height = window.innerHeight;
    for (const node of revealNodes) {
      const rect = node.getBoundingClientRect();
      node.classList.toggle('is-visible', rect.bottom > 0 && rect.top < height * .93);
    }
    revealObserver = new IntersectionObserver(entries => {
      for (const {target, isIntersecting} of entries) {
        target.classList.toggle('is-visible', isIntersecting || target.contains(document.activeElement));
      }
    }, {rootMargin: '24px 0px -5% 0px', threshold: 0});
    root.classList.add('reveal-motion');
    revealNodes.forEach(node => revealObserver.observe(node));
  }
  for (const node of revealNodes) {
    const siblings = [...node.parentElement.children].filter(el => el.hasAttribute('data-reveal'));
    node.style.setProperty('--reveal-delay', `${Math.min(siblings.indexOf(node), 3) * 65}ms`);
    if (node.matches('figure, .chapter-media, .demo-visual, article, .pair, .feature-card, .partner-card')) {
      node.classList.add('reveal-surface');
    }
  }
  syncReveals();
  document.addEventListener('focusin', event => {
    for (const node of revealNodes) if (node.contains(event.target)) node.classList.add('is-visible');
  });

  // Domain cards, accessible as real buttons. Mouse drag + touch native swipe.
  const domains = {
    air: {
      title: "Military aviation", index: "D/ 01",
      description: "Select an observed military track to see altitude, speed, callsign, identity evidence and source age, then replay its collected history. A missing signal is not proof an aircraft is absent."
    },
    sea: {
      title: "Naval activity", index: "D/ 02",
      description: "Compare AIS contacts with published exercises, deployments and port visits, kept visibly separate. A publication location is a report, not a live ship position."
    },
    orbit: {
      title: "Orbital intelligence", index: "D/ 03",
      description: "Follow public military-associated and dual-use satellites by NORAD identity, with predicted ground tracks and data age. Orbits are modeled, not detections, and imagery records are separate."
    },
    notam: {
      title: "NOTAM intelligence", index: "D/ 04",
      description: "Check whether a published notice overlaps your theater. See its geometry, validity window and source text, then capture the map view. It is a reference, not an official flight briefing."
    },
    gnss: {
      title: "GNSS monitoring", index: "D/ 05",
      description: "Compare reported GNSS degradation by area, severity and observation window, and look for patterns next to other context. Degradation alone does not locate a jammer or name who is responsible."
    },
    conflict: {
      title: "Conflict intelligence", index: "D/ 06",
      description: "Browse reported missile, drone and strike events with sources, dates and location precision, alongside regional hotspots. Reports can be late, incomplete or corrected."
    },
    aoi: {
      title: "Area of Interest intelligence", index: "D/ 07",
      description: "Draw an area to summarize the bases, observed assets and reported incidents in and around it. Edit the shape as your question changes. An empty result never proves absence."
    },
    imagery: {
      title: "Satellite observations", index: "D/ 08",
      description: "Open eligible event-linked imagery records with acquisition dates, locations and source metadata. When an image was captured is not where a satellite is now."
    },
    cyber: {
      title: "Cyber & infrastructure", index: "D/ 09",
      description: "See source-attributed cyber reports and internet disruptions in their geographic setting. An outage or advisory is context, not automatic proof of an attack."
    }
  };
  const rail = document.getElementById("domain-rail");
  const cards = rail ? Array.from(rail.querySelectorAll(".domain-card")) : [];
  const railCount = document.getElementById("rail-count");
  const prev = document.getElementById("rail-prev");
  const next = document.getElementById("rail-next");
  const title = document.getElementById("domain-detail-title");
  const description = document.getElementById("domain-detail-text");
  const index = document.getElementById("domain-detail-index");
  const note = document.getElementById("domain-detail-note");
  const detail = document.getElementById("domain-detail");

  function selectDomain(button) {
    const info = domains[button.dataset.domain];
    if (!info) return;
    cards.forEach((card) => {
      const active = card === button;
      card.classList.toggle("is-active", active);
      card.setAttribute("aria-pressed", String(active));
    });
    if (title) title.textContent = info.title;
    if (description) description.textContent = info.description;
    if (index) {
      // Preserve the two original child spans (D/ and 01) on every selection.
      const number = info.index.split('/').pop().trim();
      const prefix = document.createElement('span');
      prefix.textContent = 'D/';
      const value = document.createElement('span');
      value.textContent = number;
      index.replaceChildren(prefix, value);
    }
    if (note) note.textContent = info.note;
    // A tiny, opt-out transition when switching the existing domain detail.
    if (detail && !reducedMotion.matches && !root.classList.contains("motion-paused")) {
      detail.classList.remove("is-refreshed");
      void detail.offsetWidth;
      detail.classList.add("is-refreshed");
    }
    if (railCount) railCount.textContent = info.index.slice(-2) + " / " + String(cards.length).padStart(2, "0");
    if (prev) prev.disabled = cards.indexOf(button) === 0;
    if (next) next.disabled = cards.indexOf(button) === cards.length - 1;
  }

  if (rail && cards.length) {
    let dragging = false;
    let dragMoved = false;
    let suppressClick = false;
    let startX = 0;
    let startScroll = 0;

    function revealCard(card) {
      const pad = parseFloat(getComputedStyle(rail).paddingLeft) || 0;
      const delta = card.getBoundingClientRect().left - rail.getBoundingClientRect().left - pad;
      rail.scrollBy({ left: delta, behavior: reducedMotion.matches ? "auto" : "smooth" });
    }
    cards.forEach((card) => {
      card.addEventListener("click", () => {
        if (!suppressClick) { selectDomain(card); revealCard(card); }
      });
    });
    function railStep(direction) {
      const active = cards.findIndex(card => card.classList.contains("is-active"));
      const target = cards[active + direction];
      if (target) { selectDomain(target); revealCard(target); }
    }
    if (prev) prev.addEventListener("click", () => railStep(-1));
    if (next) next.addEventListener("click", () => railStep(1));
    rail.addEventListener("keydown", (event) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      if (event.key === "Home" || event.key === "End") {
        const card = cards[event.key === "Home" ? 0 : cards.length - 1];
        selectDomain(card); revealCard(card);
      } else { railStep(event.key === "ArrowLeft" ? -1 : 1); }
      cards.find(card => card.classList.contains("is-active"))?.focus({ preventScroll: true });
    });
    if (prev) prev.disabled = true;
    if (next) next.disabled = cards.length < 2;

    rail.addEventListener("pointerdown", (event) => {
      if (event.pointerType !== "mouse" || event.button !== 0) return;
      dragging = true;
      dragMoved = false;
      startX = event.clientX;
      startScroll = rail.scrollLeft;
    });
    rail.addEventListener("pointermove", (event) => {
      if (!dragging || event.pointerType !== "mouse") return;
      const distance = event.clientX - startX;
      if (Math.abs(distance) > 6) {
        if (!dragMoved) {
          dragMoved = true;
          rail.classList.add("is-dragging");
          try { rail.setPointerCapture(event.pointerId); } catch (_) { /* optional */ }
        }
        rail.scrollLeft = startScroll - distance;
      }
    });
    function stopDrag() {
      if (!dragging) return;
      dragging = false;
      rail.classList.remove("is-dragging");
      if (dragMoved) {
        suppressClick = true;
        window.setTimeout(() => { suppressClick = false; }, 30);
      }
    }
    rail.addEventListener("pointerup", stopDrag);
    rail.addEventListener("pointercancel", stopDrag);
    rail.addEventListener("lostpointercapture", stopDrag);
    rail.addEventListener("click", (event) => {
      if (suppressClick) { event.preventDefault(); event.stopImmediatePropagation(); }
    }, true);
  }

  // Footer and hero links can jump straight to a domain: select its card and bring it into view.
  document.querySelectorAll("[data-domain-link]").forEach((link) => {
    link.addEventListener("click", () => {
      const card = cards.find((c) => c.dataset.domain === link.dataset.domainLink);
      if (!card) return;
      selectDomain(card);
      if (!rail) return;
      const pad = parseFloat(getComputedStyle(rail).paddingLeft) || 0;
      const delta = card.getBoundingClientRect().left - rail.getBoundingClientRect().left - pad;
      rail.scrollBy({ left: delta, behavior: reducedMotion.matches ? "auto" : "smooth" });
    });
  });

  // Workflow timeline: start the dot-to-dot sequence once, when it scrolls into view.
  const timeline = document.querySelector(".workflow-steps");
  if (timeline) {
    if (reducedMotion.matches || !("IntersectionObserver" in window)) {
      timeline.classList.add("is-playing");
    } else {
      const timelineObserver = new IntersectionObserver((entries, observer) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        timeline.classList.add("is-playing");
        observer.disconnect();
      }, { rootMargin: "0px 0px -18% 0px", threshold: 0.15 });
      timelineObserver.observe(timeline);
    }
  }

  // Native, keyboard-accessible chapter details with smooth expand AND collapse.
  // Keep the <details> open while collapsing, then close it after the animation.
  document.querySelectorAll('details.chapter-details').forEach((details) => {
    const summary = details.querySelector('summary');
    const content = details.querySelector('.chapter-details-body');
    if (!summary || !content) return;
    let animation = null;
    let expanded = details.open;
    summary.addEventListener('click', (event) => {
      event.preventDefault();
      const opening = !expanded;
      expanded = opening;
      if (animation) { animation.onfinish = null; animation.cancel(); animation = null; }
      if (reducedMotion.matches || typeof content.animate !== 'function') {
        details.open = opening;
        content.style.height = '';
        content.style.overflow = '';
        return;
      }
      const startHeight = content.getBoundingClientRect().height;
      if (opening) details.open = true;
      content.style.overflow = 'hidden';
      const targetHeight = opening ? content.scrollHeight : 0;
      content.style.height = `${startHeight}px`;
      animation = content.animate([
        { height: `${startHeight}px`, opacity: opening ? 0.55 : 1 },
        { height: `${targetHeight}px`, opacity: opening ? 1 : 0.55 }
      ], { duration: 400, easing: 'cubic-bezier(.2,.7,.2,1)' });
      animation.onfinish = () => {
        details.open = expanded;
        content.style.height = '';
        content.style.overflow = '';
        animation = null;
      };
    });
  });

  // Smooth accordion: the panel height animates via CSS (grid-template-rows).
  // JS only flips state, keeps ARIA in sync and allows one open item at a time.
  const faqItems = Array.from(document.querySelectorAll(".faq-item"));
  function setFaq(item, open) {
    const trigger = item.querySelector(".faq-trigger");
    item.classList.toggle("is-open", open);
    if (trigger) trigger.setAttribute("aria-expanded", String(open));
    const panel = item.querySelector(".faq-panel");
    if (panel) { panel.inert = !open; panel.setAttribute("aria-hidden", String(!open)); }
  }
  faqItems.forEach((item) => {
    const trigger = item.querySelector(".faq-trigger");
    if (!trigger) return;
    setFaq(item, item.classList.contains("is-open"));
    const icon = trigger.querySelector('i[aria-hidden="true"]');
    if (icon && !icon.classList.contains('has-segments')) {
      icon.replaceChildren(...Array.from({ length: 4 }, () => document.createElement('span')));
      icon.classList.add('has-segments');
    }
    trigger.addEventListener("click", () => {
      const open = !item.classList.contains("is-open");
      faqItems.forEach((other) => { if (other !== item) setFaq(other, false); });
      setFaq(item, open);
    });
  });

  // Accessible preview tabs: click plus left/right/Home/End keyboard controls.
  const modeTabs = Array.from(document.querySelectorAll('[role="tab"][data-mode]'));
  const modePanels = modeTabs.map((tab) => document.getElementById(tab.getAttribute("aria-controls")));
  function setMode(activeIndex, focus) {
    modeTabs.forEach((tab, i) => {
      const selected = i === activeIndex;
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
      if (modePanels[i]) modePanels[i].hidden = !selected;
    });
    if (focus && modeTabs[activeIndex]) modeTabs[activeIndex].focus();
  }
  modeTabs.forEach((tab, i) => {
    tab.addEventListener("click", () => setMode(i, false));
    tab.addEventListener("keydown", (event) => {
      let nextIndex = null;
      if (event.key === "ArrowRight") nextIndex = (i + 1) % modeTabs.length;
      if (event.key === "ArrowLeft") nextIndex = (i + modeTabs.length - 1) % modeTabs.length;
      if (event.key === "Home") nextIndex = 0;
      if (event.key === "End") nextIndex = modeTabs.length - 1;
      if (nextIndex === null) return;
      event.preventDefault();
      setMode(nextIndex, true);
    });
  });

  // Hero video: muted inline playback, with a visible poster and manual retry.
  // The shared movie is copied by webpack; an optional portrait URL can be supplied in HTML.
  const video = document.getElementById("hero-video");
  const videoToggle = document.getElementById("video-toggle");
  const hero = video?.closest(".hero");
  const heroMedia = video?.closest(".hero-media");
  const network = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  const smallScreen = window.matchMedia("(max-width: 800px)");
  const mobilePortrait = window.matchMedia("(max-width: 800px) and (orientation: portrait)");

  function heroVideoSource() {
    return (mobilePortrait.matches && video?.dataset.srcPortrait) || video?.dataset.src || "";
  }
  let manuallyPaused = false;
  let explicitlyRequested = false;
  let videoInView = false;

  function mayAutoplayVideo() {
    return !reducedMotion.matches && !(network && network.saveData);
  }

  function updateVideoLabel() {
    if (!video || !videoToggle) return;
    const playing = !video.paused && !video.ended && !video.error;
    videoToggle.classList.toggle("is-playing", playing);
    const label = videoToggle.querySelector(".video-toggle-label");
    if (label) label.textContent = playing ? "PAUSE MOTION" : "PLAY MOTION";
    videoToggle.setAttribute("aria-label", playing ? "Pause background video" : "Play background video");
  }

  function pauseHeroVideo() {
    if (!video) return;
    video.autoplay = false;
    video.pause();
    updateVideoLabel();
  }

  function attemptVideoPlay(userInitiated = false) {
    if (!video || manuallyPaused || document.hidden || (!videoInView && !userInitiated)
        || root.classList.contains("motion-paused")) return;
    if (!(explicitlyRequested || mayAutoplayVideo())) return;
    const source = heroVideoSource();
    if (!source) return;
    // Set the actual media properties before loading or playing (important for mobile Safari).
    video.defaultMuted = true;
    video.muted = true;
    video.playsInline = true;
    video.autoplay = true;
    if (video.getAttribute("src") !== source || (userInitiated && video.error)) {
      heroMedia?.classList.remove("has-video-frame");
      video.src = source;
      video.load();
    }
    try {
      const playResult = video.play();
      if (playResult && typeof playResult.catch === "function") {
        playResult.catch(() => updateVideoLabel());
      }
    } catch (_) {
      updateVideoLabel();
    }
  }

  if (video && videoToggle && hero) {
    videoToggle.hidden = false;
    updateVideoLabel();
    video.addEventListener("playing", () => {
      if (manuallyPaused || document.hidden || !videoInView || root.classList.contains("motion-paused")
          || !(explicitlyRequested || mayAutoplayVideo())) {
        pauseHeroVideo();
        return;
      }
      heroMedia?.classList.add("has-video-frame");
      updateVideoLabel();
    });
    video.addEventListener("pause", updateVideoLabel);
    video.addEventListener("error", () => {
      heroMedia?.classList.remove("has-video-frame");
      video.autoplay = false;
      updateVideoLabel(); // Keep the control available for retry and preserve the poster.
    });
    videoToggle.addEventListener("click", () => {
      if (video.paused || video.error) {
        explicitlyRequested = true;
        manuallyPaused = false;
        // Play directly inside the tap handler, even before the observer callback runs.
        const rect = hero.getBoundingClientRect();
        videoInView = rect.bottom > 0 && rect.top < window.innerHeight;
        attemptVideoPlay(true);
      } else {
        manuallyPaused = true;
        pauseHeroVideo();
      }
    });
    const rect = hero.getBoundingClientRect();
    videoInView = rect.bottom > 0 && rect.top < window.innerHeight;
    if (videoInView) attemptVideoPlay();
    if ("IntersectionObserver" in window) {
      const videoObserver = new IntersectionObserver((entries) => {
        videoInView = entries.some((entry) => entry.isIntersecting);
        if (videoInView) attemptVideoPlay();
        else pauseHeroVideo();
      }, { threshold: 0 });
      videoObserver.observe(hero);
    }
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) pauseHeroVideo();
      else attemptVideoPlay();
    });
    window.addEventListener("pageshow", () => attemptVideoPlay());
    const handleOrientationChange = () => attemptVideoPlay();
    if (typeof mobilePortrait.addEventListener === "function") {
      mobilePortrait.addEventListener("change", handleOrientationChange);
    } else if (typeof mobilePortrait.addListener === "function") {
      mobilePortrait.addListener(handleOrientationChange);
    }
    const handleConnectionChange = () => {
      if (!(explicitlyRequested || mayAutoplayVideo())) pauseHeroVideo();
      else attemptVideoPlay();
    };
    network?.addEventListener?.("change", handleConnectionChange);
  }


  // Lazy-load the temporary hero movie as a background in the Domains and Tools sections.
  // The existing hero video toggle remains independent; these backgrounds have no controls.
  // Honor Save-Data, reduced-motion, small-screen and tab-visibility preferences.
  const sectionBackgroundVideos = Array.from(document.querySelectorAll('.section-background-video[data-src]'));
  function syncSectionBackgroundVideos() {
    sectionBackgroundVideos.forEach((sectionVideo) => {
      const shouldPlay = sectionVideo.dataset.inView === 'true'
        && !document.hidden && !root.classList.contains('motion-paused') && mayAutoplayVideo() && !smallScreen.matches;
      if (!shouldPlay) {
        sectionVideo.pause();
        return;
      }
      if (!sectionVideo.getAttribute('src') && sectionVideo.dataset.src) {
        sectionVideo.src = sectionVideo.dataset.src;
        sectionVideo.load();
      }
      if (sectionVideo.paused) {
        const playResult = sectionVideo.play();
        if (playResult && typeof playResult.catch === 'function') {
          playResult.catch(() => {}); // Poster remains if autoplay is blocked.
        }
      }
    });
  }
  if (sectionBackgroundVideos.length) {
    if ('IntersectionObserver' in window) {
      const sectionVideoObserver = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          entry.target.dataset.inView = String(entry.isIntersecting);
        });
        syncSectionBackgroundVideos();
      }, { threshold: 0.05 });
      sectionBackgroundVideos.forEach((item) => sectionVideoObserver.observe(item));
    } else {
      sectionBackgroundVideos.forEach((item) => { item.dataset.inView = 'true'; });
      syncSectionBackgroundVideos();
    }
    document.addEventListener('visibilitychange', syncSectionBackgroundVideos);
    [reducedMotion, smallScreen, network].forEach((queryOrConnection) => {
      if (!queryOrConnection) return;
      if (typeof queryOrConnection.addEventListener === 'function') {
        queryOrConnection.addEventListener('change', syncSectionBackgroundVideos);
      } else if (typeof queryOrConnection.addListener === 'function') {
        queryOrConnection.addListener(syncSectionBackgroundVideos);
      }
    });
  }

  const motionControl = document.createElement('button');
  motionControl.type = 'button';
  motionControl.className = 'motion-preference';
  motionControl.textContent = 'Pause motion';
  motionControl.setAttribute('aria-pressed', 'false');
  const motionHost = document.querySelector('.site-footer .shell') || document.querySelector('.site-footer');
  if (motionHost) motionHost.append(motionControl);
  motionControl.addEventListener('click', () => {
    const paused = root.classList.toggle('motion-paused');
    motionControl.setAttribute('aria-pressed', String(paused));
    motionControl.textContent = paused ? 'Resume motion' : 'Pause motion';
    syncReveals();
    if (paused && video) pauseHeroVideo();
    else attemptVideoPlay();
    if (videoToggle) updateVideoLabel();
    requestScrollRender();
    syncSectionBackgroundVideos();
  });
  function motionChange() {
    syncReveals();
    if (reducedMotion.matches) {
      parallaxItems.forEach((item) => item.style.removeProperty("--parallax-y"));
      showEverything();
      if (video) pauseHeroVideo();
      if (videoToggle) updateVideoLabel();
    } else {
      requestScrollRender();
      attemptVideoPlay();
    }
  }
  if (typeof reducedMotion.addEventListener === "function") reducedMotion.addEventListener("change", motionChange);
  else if (typeof reducedMotion.addListener === "function") reducedMotion.addListener(motionChange);
})();


/* Reusable decorative shimmer. CSS owns all appearance and animation. */
(() => {
  "use strict";
  const layers = [];
  const observer = "IntersectionObserver" in window
    ? new IntersectionObserver(entries => {
        for (const entry of entries) {
          entry.target.dataset.shimmerVisible = String(entry.isIntersecting);
          sync(entry.target);
        }
      }) : null;

  function sync(layer) {
    const fixed = layer.parentElement?.classList.contains("shimmer-fixed");
    layer.classList.toggle("is-paused", document.hidden || (!fixed && layer.dataset.shimmerVisible === "false"));
  }

  function init() {
    document.querySelectorAll(".shimmer-bg").forEach(section => {
      if (section.querySelector(":scope > .shimmer-layer")) return;
      const layer = document.createElement("div");
      layer.className = "shimmer-layer";
      layer.setAttribute("aria-hidden", "true");
      const noise = document.createElement("div");
      noise.className = "shimmer-noise";
      const grid = document.createElement("div");
      grid.className = "shimmer-grid";
      noise.appendChild(grid);
      layer.appendChild(noise);
      section.prepend(layer);
      layers.push(layer);
      if (observer && !section.classList.contains("shimmer-fixed")) {
        layer.dataset.shimmerVisible = "false";
        observer.observe(layer);
      } else {
        layer.dataset.shimmerVisible = "true";
      }
      sync(layer);
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
  document.addEventListener("visibilitychange", () => layers.forEach(sync));
})();


/* StratOps branded GIF preloader. Never block content if the asset fails. */
(() => {
  const loader = document.querySelector('.page-preloader');
  if (!loader || document.readyState === 'complete' || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  let finished = false;
  const finish = () => { finished = true; loader.hidden = true; };
  window.addEventListener('load', finish, { once: true });
  window.setTimeout(finish, 1800);
  document.addEventListener('focusin', finish, { once: true });
  const image = new Image();
  image.alt = '';
  image.onload = () => {
    if (finished || document.readyState === 'complete') return finish();
    loader.replaceChildren(image);
    loader.hidden = false;
  };
  image.onerror = finish;
  image.src = '/assets/images/web/stratops-loader.gif';
})();


/* Wave Particles: adapted from the Josh Miller example supplied by the user.
   Local canvas, original noise/wave equations, CSS-controlled settings. */
(() => {
  'use strict';
    const SimplexNoise = function() {
        const grad3 = [[1,1,0],[-1,1,0],[1,-1,0],[-1,-1,0],[1,0,1],[-1,0,1],[1,0,-1],[-1,0,-1],[0,1,1],[0,-1,1],[0,1,-1],[0,-1,-1]];
        const p = [];
        for (let i = 0; i < 256; i++) {
            p[i] = Math.floor(Math.random() * 256);
        }
        
        const perm = new Array(512);
        const permMod12 = new Array(512);
        for (let i = 0; i < 512; i++) {
            perm[i] = p[i & 255];
            permMod12[i] = perm[i] % 12;
        }

        const F2 = 0.5 * (Math.sqrt(3) - 1);
        const G2 = (3 - Math.sqrt(3)) / 6;

        const dot = (g, x, y) => g[0] * x + g[1] * y;

        return {
            noise: function(xin, yin) {
                let n0, n1, n2;
                
                const s = (xin + yin) * F2;
                const i = Math.floor(xin + s);
                const j = Math.floor(yin + s);
                const t = (i + j) * G2;
                const X0 = i - t;
                const Y0 = j - t;
                const x0 = xin - X0;
                const y0 = yin - Y0;
                
                const i1 = x0 > y0 ? 1 : 0;
                const j1 = x0 > y0 ? 0 : 1;
                
                const x1 = x0 - i1 + G2;
                const y1 = y0 - j1 + G2;
                const x2 = x0 - 1 + 2 * G2;
                const y2 = y0 - 1 + 2 * G2;
                
                const ii = i & 255;
                const jj = j & 255;
                
                const gi0 = permMod12[ii + perm[jj]];
                const gi1 = permMod12[ii + i1 + perm[jj + j1]];
                const gi2 = permMod12[ii + 1 + perm[jj + 1]];
                
                let t0 = 0.5 - x0 * x0 - y0 * y0;
                if (t0 < 0) n0 = 0;
                else {
                    t0 *= t0;
                    n0 = t0 * t0 * dot(grad3[gi0], x0, y0);
                }
                
                let t1 = 0.5 - x1 * x1 - y1 * y1;
                if (t1 < 0) n1 = 0;
                else {
                    t1 *= t1;
                    n1 = t1 * t1 * dot(grad3[gi1], x1, y1);
                }
                
                let t2 = 0.5 - x2 * x2 - y2 * y2;
                if (t2 < 0) n2 = 0;
                else {
                    t2 *= t2;
                    n2 = t2 * t2 * dot(grad3[gi2], x2, y2);
                }
                
                return 70 * (n0 + n1 + n2);
            }
        };
    };


  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const states = [];
  const number = (css, name, fallback, min, max) => {
    const n = parseFloat(css.getPropertyValue('--dunes-' + name));
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  };
  function mount(panel) {
    if (panel.querySelector(':scope > .dunes-layer')) return;
    const layer = document.createElement('div');
    layer.className = 'dunes-layer';
    layer.setAttribute('aria-hidden', 'true');
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    layer.append(canvas); panel.prepend(layer);
    const noise = new SimplexNoise();
    let w=0,h=0, particles=[], settings, frame=0, last=0, time=0;
    let visible = !('IntersectionObserver' in window), mx=0,my=0,tx=0,ty=0;
    const running = () => visible && !document.hidden && !reduced.matches && !document.documentElement.classList.contains('motion-paused') && w>0 && h>0;
    function draw() {
      if (!w || !h || !settings) return;
      const c=settings;
      ctx.clearRect(0,0,w,h);
      ctx.fillStyle=c.color;
      ctx.beginPath();
      const ox=mx*c.parallax, oy=my*c.parallax;
      for (const p of particles) {
        let offset=0;
        for(let j=1;j<=c.waves;j++) {
          const amplitude=c.height/(j*c.smoothing);
          offset += (noise.noise(p.x*c.noise,p.y*c.noise+time*j*.2)+Math.sin(p.x*c.frequency*j+time))*amplitude;
        }
        const x=p.x+ox*(1-p.y/h), y=p.y+offset+oy*(p.x/w-.5);
        const r=p.r*c.size;
        ctx.moveTo(x+r,y); ctx.arc(x,y,r,0,Math.PI*2);
      }
      ctx.fill();
    }
    function tick(now) {
      frame=0;
      if (!running()) {last=0;return;}
      if (!last) last=now;
      const dt=now-last;
      if(dt>=1000/settings.fps-1) {
        time+=settings.speed*Math.min(dt,100)*.06;
        const blend=1-Math.pow(.9,dt*.06);
        mx+=(tx-mx)*blend; my+=(ty-my)*blend;
        draw(); last=now;
      }
      frame=requestAnimationFrame(tick);
    }
    function sync() {
      if (running()) {if(!frame) {last=0;frame=requestAnimationFrame(tick);}}
      else {if(frame) cancelAnimationFrame(frame);frame=0;last=0;}
    }
    function resize() {
      const css=getComputedStyle(panel);
      const rect=layer.getBoundingClientRect();
      w=rect.width;h=rect.height;
      if(!w||!h){sync();return;}
      settings={count:Math.round(number(css,'particle-count',10000,0,30000)),size:number(css,'particle-size',.8,.1,5),color:css.getPropertyValue('--dunes-color').trim()||'#ffffff',waves:Math.round(number(css,'wave-count',3,1,10)),height:number(css,'wave-height',120,0,300),speed:number(css,'wave-speed',.005,0,.1),frequency:number(css,'wave-frequency',.005,.0001,.02),noise:number(css,'noise-scale',.003,.0001,.01),smoothing:number(css,'smoothing',1.2,.1,5),parallax:number(css,'parallax-strength',50,0,100),fps:number(css,'fps',30,10,60)};
      const dpr=Math.min(window.devicePixelRatio||1,2);
      canvas.width=Math.max(1,Math.round(w*dpr));canvas.height=Math.max(1,Math.round(h*dpr));
      ctx.setTransform(canvas.width/w,0,0,canvas.height/h,0,0);
      particles=Array.from({length:settings.count},()=>({x:Math.random()*w,y:Math.random()*h,r:.5+Math.random()}));
      draw();sync();
    }
    panel.addEventListener('pointermove', e=>{
      if(e.pointerType==='touch') return;
      const r=layer.getBoundingClientRect();
      tx=Math.max(-1,Math.min(1,(e.clientX-r.left)/Math.max(r.width,1)*2-1));
      ty=Math.max(-1,Math.min(1,(e.clientY-r.top)/Math.max(r.height,1)*2-1));
    },{passive:true});
    panel.addEventListener('pointerleave',()=>{tx=ty=0;});
    if('ResizeObserver' in window) new ResizeObserver(resize).observe(layer);
    else window.addEventListener('resize',resize,{passive:true});
    if('IntersectionObserver' in window) new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;sync();}).observe(panel);
    states.push(sync);resize();
  }
  const syncAll=()=>states.forEach(sync=>sync());
  function init(){document.querySelectorAll('.dunes-bg, .wave-particles-bg').forEach(mount);}
  if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',init,{once:true});else init();
  document.addEventListener('visibilitychange',syncAll);
  if(reduced.addEventListener) reduced.addEventListener('change',syncAll);else reduced.addListener(syncAll);
  new MutationObserver(syncAll).observe(document.documentElement,{attributes:true,attributeFilter:['class']});
})();

/* Topographic background: section-local, no external dependencies. */
(() => {
const SimplexNoise = function() {
        const grad3 = [[1,1,0],[-1,1,0],[1,-1,0],[-1,-1,0],[1,0,1],[-1,0,1],[1,0,-1],[-1,0,-1],[0,1,1],[0,-1,1],[0,1,-1],[0,-1,-1]];
        const p = [];
        for (let i = 0; i < 256; i++) {
            p[i] = Math.floor(Math.random() * 256);
        }
        
        const perm = new Array(512);
        const permMod12 = new Array(512);
        for (let i = 0; i < 512; i++) {
            perm[i] = p[i & 255];
            permMod12[i] = perm[i] % 12;
        }

        const F2 = 0.5 * (Math.sqrt(3) - 1);
        const G2 = (3 - Math.sqrt(3)) / 6;

        const dot = (g, x, y) => g[0] * x + g[1] * y;

        return {
            noise: function(xin, yin) {
                let n0, n1, n2;
                
                const s = (xin + yin) * F2;
                const i = Math.floor(xin + s);
                const j = Math.floor(yin + s);
                const t = (i + j) * G2;
                const X0 = i - t;
                const Y0 = j - t;
                const x0 = xin - X0;
                const y0 = yin - Y0;
                
                const i1 = x0 > y0 ? 1 : 0;
                const j1 = x0 > y0 ? 0 : 1;
                
                const x1 = x0 - i1 + G2;
                const y1 = y0 - j1 + G2;
                const x2 = x0 - 1 + 2 * G2;
                const y2 = y0 - 1 + 2 * G2;
                
                const ii = i & 255;
                const jj = j & 255;
                
                const gi0 = permMod12[ii + perm[jj]];
                const gi1 = permMod12[ii + i1 + perm[jj + j1]];
                const gi2 = permMod12[ii + 1 + perm[jj + 1]];
                
                let t0 = 0.5 - x0 * x0 - y0 * y0;
                if (t0 < 0) n0 = 0;
                else {
                    t0 *= t0;
                    n0 = t0 * t0 * dot(grad3[gi0], x0, y0);
                }
                
                let t1 = 0.5 - x1 * x1 - y1 * y1;
                if (t1 < 0) n1 = 0;
                else {
                    t1 *= t1;
                    n1 = t1 * t1 * dot(grad3[gi1], x1, y1);
                }
                
                let t2 = 0.5 - x2 * x2 - y2 * y2;
                if (t2 < 0) n2 = 0;
                else {
                    t2 *= t2;
                    n2 = t2 * t2 * dot(grad3[gi2], x2, y2);
                }
                
                return 70 * (n0 + n1 + n2);
            }
        };
    };



  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const states = [];
  class TopoField {
    constructor(panel) {
      this.panel = panel;
      this.layer = document.createElement('div');
      this.layer.className = 'topo-layer';
      this.layer.setAttribute('aria-hidden','true');
      this.svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
      this.layer.append(this.svg); panel.prepend(this.layer);
      this.noise = new SimplexNoise(); this.paths=[]; this.t=0;
      this.mouse={x:0,y:0,active:false}; this.animate=true; this.smoothIters=1;
      this.visible=!('IntersectionObserver' in window); this.frame=0; this.last=0;
      panel.addEventListener('pointermove', e=>{ if(e.pointerType==='touch') return; const r=this.layer.getBoundingClientRect(); this.mouse={x:e.clientX-r.left,y:e.clientY-r.top,active:true}; }, {passive:true});
      panel.addEventListener('pointerleave',()=>{this.mouse.active=false;});
      if('IntersectionObserver' in window) new IntersectionObserver(([e])=>{this.visible=e.isIntersecting;this.sync();}).observe(panel);
      if('ResizeObserver' in window) new ResizeObserver(()=>this.resize()).observe(this.layer);
      else window.addEventListener('resize',()=>this.resize(),{passive:true});
      this.resize();
    }
    resize(){
      const r=this.layer.getBoundingClientRect(), css=getComputedStyle(this.panel);
      const n=(key,f,min,max)=>{const v=parseFloat(css.getPropertyValue('--topo-'+key));return Number.isFinite(v)?Math.max(min,Math.min(max,v)):f;};
      this.w=r.width;this.h=r.height;if(!this.w||!this.h){this.sync();return;}
      this.step=Math.max(n('grid-step',20,10,100),Math.sqrt(this.w*this.h/12000));
      this.scale=n('noise-scale',500,50,3000);this.speed=n('speed',.008,0,.1);this.fps=n('fps',20,5,30);
      const count=Math.round(n('level-count',14,2,24));this.levels=Array.from({length:count},(_,i)=>-.55+1.1*i/(count-1));
      this.svg.setAttribute('viewBox',`0 0 ${this.w} ${this.h}`);
      while(this.paths.length<count){const path=document.createElementNS('http://www.w3.org/2000/svg','path');this.svg.append(path);this.paths.push(path);}
      while(this.paths.length>count)this.paths.pop().remove();
      this.gw=Math.floor(this.w/this.step)+3;this.gh=Math.floor(this.h/this.step)+3;this.field=new Float32Array(this.gw*this.gh);
      this.draw();this.sync();
    }
    running(){return this.visible && !document.hidden && !reduced.matches && !document.documentElement.classList.contains('motion-paused') && this.w>0 && this.h>0;}
    sync(){if(this.running()){if(!this.frame){this.last=0;this.frame=requestAnimationFrame(t=>this.tick(t));}}else{cancelAnimationFrame(this.frame);this.frame=0;this.last=0;}}
    draw(){this.buildField();this.levels.forEach((level,i)=>this.paths[i].setAttribute('d',this.linesToPath(this.contoursForLevel(level))));}
    tick(now){this.frame=0;if(!this.running())return;if(!this.last)this.last=now;const dt=now-this.last;if(dt>=1000/this.fps-1){this.t+=this.speed*Math.min(dt,100)/16.67;this.draw();this.last=now;}this.frame=requestAnimationFrame(t=>this.tick(t));}
  buildField() {
    const { gw, gh, step, scale } = this;
    const t = this.t;

    const mx = this.mouse.x;
    const my = this.mouse.y;

    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        const px = x * step;
        const py = y * step;

        // base noise (2D)
        const nx = (px + (this.animate ? t * 40 : 0)) / scale;
        const ny = (py + (this.animate ? t * 25 : 0)) / scale;
        let v = this.noise.noise(nx, ny);

        // add some secondary detail
        v += 0.35 * this.noise.noise(nx * 2.0, ny * 2.0);
        v += 0.15 * this.noise.noise(nx * 4.0, ny * 4.0);

        // mouse "hill" (optional)
        if (this.mouse.active) {
          const dx = px - mx, dy = py - my;
          const d2 = dx * dx + dy * dy;
          const rad = 260; // influence radius
          const m = Math.exp(-d2 / (rad * rad));
          v += m * 0.65;
        }

        this.field[y * gw + x] = v;
      }
    }
  }

  // Marching Squares for one level; returns array of polylines (each polyline is array of points)
  contoursForLevel(level) {
    const { gw, gh, step, field } = this;
    const segs = [];

    // helper: linear interpolation along an edge
    const lerp = (a, b, va, vb) => {
      const t = (level - va) / (vb - va + 1e-9);
      return a + (b - a) * t;
    };

    for (let y = 0; y < gh - 1; y++) {
      for (let x = 0; x < gw - 1; x++) {
        const i0 = y * gw + x;
        const i1 = i0 + 1;
        const i2 = i0 + gw + 1;
        const i3 = i0 + gw;

        const v0 = field[i0];
        const v1 = field[i1];
        const v2 = field[i2];
        const v3 = field[i3];

        // bitmask
        let c = 0;
        if (v0 >= level) c |= 1;
        if (v1 >= level) c |= 2;
        if (v2 >= level) c |= 4;
        if (v3 >= level) c |= 8;

        if (c === 0 || c === 15) continue;

        const x0 = x * step, y0 = y * step;
        const x1 = (x + 1) * step, y1 = (y + 1) * step;

        // compute edge intersection points (if needed)
        // edges: 0 top (v0-v1), 1 right (v1-v2), 2 bottom (v3-v2), 3 left (v0-v3)
        const pt = new Array(4);

        const top = () => ({ x: lerp(x0, x1, v0, v1), y: y0 });
        const right = () => ({ x: x1, y: lerp(y0, y1, v1, v2) });
        const bottom = () => ({ x: lerp(x0, x1, v3, v2), y: y1 });
        const left = () => ({ x: x0, y: lerp(y0, y1, v0, v3) });

        // cases -> segments
        // Standard marching squares table (ambiguous 5/10 handled by splitting)
        switch (c) {
          case 1:
          case 14: segs.push([left(), top()]); break;
          case 2:
          case 13: segs.push([top(), right()]); break;
          case 3:
          case 12: segs.push([left(), right()]); break;
          case 4:
          case 11: segs.push([right(), bottom()]); break;
          case 5:
            // ambiguous: two segments
            segs.push([left(), top()]);
            segs.push([right(), bottom()]);
            break;
          case 6:
          case 9: segs.push([top(), bottom()]); break;
          case 7:
          case 8: segs.push([left(), bottom()]); break;
          case 10:
            // ambiguous: two segments
            segs.push([top(), right()]);
            segs.push([left(), bottom()]);
            break;
        }
      }
    }

    return this.stitchSegments(segs);
  }

  // connect small segments into polylines
  stitchSegments(segs) {
    const key = (p) => `${Math.round(p.x)}|${Math.round(p.y)}`;
    const map = new Map();

    // build adjacency
    for (const [a, b] of segs) {
      const ka = key(a), kb = key(b);
      if (!map.has(ka)) map.set(ka, []);
      if (!map.has(kb)) map.set(kb, []);
      map.get(ka).push({ p: b, k: kb });
      map.get(kb).push({ p: a, k: ka });
    }

    const used = new Set();
    const lines = [];

    for (const [a, b] of segs) {
      const ka = key(a), kb = key(b);
      const edgeId = ka < kb ? `${ka}__${kb}` : `${kb}__${ka}`;
      if (used.has(edgeId)) continue;

      // walk forward
      const line = [a, b];
      used.add(edgeId);

      // extend at end
      let end = b, kend = kb;
      while (true) {
        const nexts = map.get(kend) || [];
        let found = null;
        for (const n of nexts) {
          const k2 = n.k;
          const e2 = kend < k2 ? `${kend}__${k2}` : `${k2}__${kend}`;
          if (!used.has(e2)) { found = { p: n.p, k: k2, e: e2 }; break; }
        }
        if (!found) break;
        used.add(found.e);
        line.push(found.p);
        kend = found.k;
      }

      // extend at start
      let start = a, kstart = ka;
      while (true) {
        const nexts = map.get(kstart) || [];
        let found = null;
        for (const n of nexts) {
          const k2 = n.k;
          const e2 = kstart < k2 ? `${kstart}__${k2}` : `${k2}__${kstart}`;
          if (!used.has(e2)) { found = { p: n.p, k: k2, e: e2 }; break; }
        }
        if (!found) break;
        used.add(found.e);
        line.unshift(found.p);
        kstart = found.k;
      }

      // optional smoothing
      const smooth = (pts) => {
        let out = pts;
        for (let i = 0; i < this.smoothIters; i++) {
          const n = [];
          n.push(out[0]);
          for (let j = 0; j < out.length - 1; j++) {
            const p = out[j], q = out[j + 1];
            const p1 = { x: 0.75 * p.x + 0.25 * q.x, y: 0.75 * p.y + 0.25 * q.y };
            const p2 = { x: 0.25 * p.x + 0.75 * q.x, y: 0.25 * p.y + 0.75 * q.y };
            n.push(p1, p2);
          }
          n.push(out[out.length - 1]);
          out = n;
        }
        return out;
      };

      if (line.length >= 6) lines.push(smooth(line));
    }

    return lines;
  }

  // polylines -> svg path string
  linesToPath(lines) {
    let d = "";
    for (const pts of lines) {
      if (pts.length < 2) continue;
      d += `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)} `;
      for (let i = 1; i < pts.length; i++) {
        d += `L ${pts[i].x.toFixed(2)} ${pts[i].y.toFixed(2)} `;
      }
    }
    return d;
  }


  }
  function init(){document.querySelectorAll('.topo-bg').forEach(panel=>{if(!panel.querySelector(':scope > .topo-layer')) states.push(new TopoField(panel));});}
  const sync=()=>states.forEach(s=>s.sync());
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
  document.addEventListener('visibilitychange',sync);
  if(reduced.addEventListener)reduced.addEventListener('change',sync);else reduced.addListener(sync);
  new MutationObserver(sync).observe(document.documentElement,{attributes:true,attributeFilter:['class']});
})();

/* Opt-in randomized heading decode. Original text nodes are never split or replaced. */
(() => {
  'use strict';
  const root = document.documentElement;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  // Unsupported browsers keep the normal, fully visible heading.
  if (!window.Highlight || !window.CSS?.highlights || !('IntersectionObserver' in window)) return;
  const hidden = new Highlight();
  CSS.highlights.set('stratops-decode-hidden', hidden);
  const states = new Map();
  const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
  const pick = values => values[Math.floor(Math.random() * values.length)];
  const paused = () => reduced.matches || root.classList.contains('motion-paused');
  function settings(element) {
    const css = getComputedStyle(element);
    const raw = key => css.getPropertyValue('--decode-' + key).trim();
    const num = (key, fallback) => {
      const value = parseFloat(raw(key));
      return Number.isFinite(value) ? value : fallback;
    };
    const ms = (key, fallback) => Math.max(0, num(key, fallback) * (/^[\d.]+s$/i.test(raw(key)) ? 1000 : 1));
    const probability = (key, fallback) => clamp(num(key, fallback), 0, 1);
    return {
      duration: Math.max(1, ms('duration', 600)), delay: ms('delay', 200),
      speed: Math.max(1, ms('speed', 25)), jitter: ms('random-interval', 45),
      start: ms('random-start', 120), fade: ms('fade', 55),
      settle: probability('settle-min', .45), block: probability('block-chance', .30),
      blank: probability('blank-chance', .12), blink: probability('blink-min', .25),
      levels: ['dark', 'medium', 'light'].map((key, i) => probability('block-' + key, [.2,.5,1][i])),
      glyphs: Array.from(raw('characters').replace(/^(["'])(.*)\1$/, '$2') || 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'),
      replay: num('replay', 1) !== 0,
      threshold: probability('threshold', .15)
    };
  }

  const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, {granularity:'grapheme'}) : null;
  function collect(element) {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const parent = node.parentElement;
        return /\S/.test(node.data) && parent.closest('.decode') === element &&
          !parent.closest('svg,script,style,textarea,[aria-hidden="true"]')
          ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      }
    });
    const chars = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      let offset = 0;
      for (const letter of segmenter ? Array.from(segmenter.segment(node.data), x => x.segment) : Array.from(node.data)) {
        const begin = offset; offset += letter.length;
        if (!/\S/.test(letter)) continue;
        const range = document.createRange();
        range.setStart(node, begin); range.setEnd(node, offset);
        chars.push({range, parent: node.parentElement});
      }
    }
    return chars;
  }
  function clear(state) {
    cancelAnimationFrame(state.frame); state.frame = 0;
    for (const c of state.chars) hidden.delete(c.range);
    state.layer?.remove(); state.layer = null;
    state.element.removeAttribute('data-decode-anchor');
  }
  function reset(state) {
    clear(state);
    state.chars = collect(state.element);
    state.played = false;
    state.element.dataset.decodeState = 'idle';
    if (!paused()) for (const c of state.chars) hidden.add(c.range);
  }
  function finish(state) {
    clear(state);
    state.element.dataset.decodeState = 'complete';
    state.played = true;
  }
  function play(state, extraDelay = 0) {
    reset(state);
    if (paused() || !state.chars.length) { finish(state); return; }
    const element = state.element, s = settings(element);
    state.played = true;
    if (getComputedStyle(element).position === 'static') element.setAttribute('data-decode-anchor', '');
    const layer = document.createElement('span');
    layer.className = 'decode-layer'; layer.setAttribute('aria-hidden', 'true');
    element.append(layer); state.layer = layer;
    const base = layer.getBoundingClientRect();
    const sx = layer.offsetWidth ? base.width / layer.offsetWidth : 1;
    const sy = layer.offsetHeight ? base.height / layer.offsetHeight : 1;
    if (!sx || !sy) { finish(state); return; }
    const fragment = document.createDocumentFragment();
    for (const c of state.chars) {
      const rect = c.range.getBoundingClientRect();
      if (!rect.width || !rect.height) { hidden.delete(c.range); c.done = true; continue; }
      const font = getComputedStyle(c.parent);
      const char = document.createElement('span'); char.className = 'decode-char';
      char.dataset.state = 'blank';
      char.style.left = `${(rect.left - base.left + rect.width / 2) / sx}px`;
      char.style.top = `${(rect.top - base.top + rect.height / 2) / sy}px`;
      char.style.fontFamily = font.fontFamily; char.style.fontSize = font.fontSize;
      char.style.fontWeight = font.fontWeight; char.style.fontStyle = font.fontStyle;
      char.style.color = font.color;
      fragment.append(char); c.char = char;
      c.start = Math.random() * Math.min(s.start, s.duration * .5);
      c.end = c.start + (s.duration - c.start) * (s.settle + Math.random() * (1 - s.settle));
      c.next = c.start; c.done = false;
    }
    layer.append(fragment);
    const start = performance.now() + s.delay + extraDelay;
    function frame(now) {
      if (paused() || document.hidden || !element.isConnected) { finish(state); return; }
      const elapsed = now - start;
      if (elapsed < 0) { state.frame = requestAnimationFrame(frame); return; }
      element.dataset.decodeState = 'playing';
      let pending = false;
      for (const c of state.chars) {
        if (c.done) continue;
        if (elapsed >= c.end) {
          hidden.delete(c.range); c.char.dataset.state = 'blank'; c.done = true; continue;
        }
        pending = true;
        if (elapsed < c.next) continue;
        c.next = elapsed + s.speed + Math.random() * s.jitter;
        const r = Math.random();
        if (r < s.blank) c.char.dataset.state = 'blank';
        else if (r < s.blank + (1 - s.blank) * s.block) {
          c.char.style.setProperty('--decode-current-opacity', pick(s.levels));
          c.char.dataset.state = 'block';
        } else {
          c.char.dataset.glyph = pick(s.glyphs);
          c.char.style.setProperty('--decode-current-opacity', s.blink + Math.random() * (1 - s.blink));
          c.char.dataset.state = 'glyph';
        }
      }
      if (pending) state.frame = requestAnimationFrame(frame);
      else finish(state);
    }
    state.frame = requestAnimationFrame(frame);
  }
  // Mobile navigation: reuse the decode engine, but trigger from menu opening,
  // not viewport intersection (closed menus can still intersect the viewport).
  const menuBreakpoint = window.matchMedia('(max-width: 980px)');
  const menuHeader = document.getElementById('site-header');
  const menuNav = document.getElementById('site-navigation');
  const menuStates = new Map();
  let menuWasOpen = false;
  function syncMenuDecode() {
    if (!menuHeader || !menuNav) return;
    const open = menuBreakpoint.matches && menuHeader.classList.contains('is-open');
    if (!open || paused() || document.hidden) {
      for (const state of menuStates.values()) {
        finish(state);
        state.element.removeAttribute('data-decode-ready');
        state.element.removeAttribute('data-decode-state');
        if (!state.hadDecode) state.element.classList.remove('decode');
      }
      menuStates.clear();
      menuWasOpen = open;
      return;
    }
    if (menuWasOpen) return;
    menuWasOpen = true;
    const raw = getComputedStyle(root).getPropertyValue('--decode-menu-stagger').trim();
    const parsed = parseFloat(raw);
    const stagger = Number.isFinite(parsed) ? Math.max(0, parsed * (/s$/i.test(raw) && !/ms$/i.test(raw) ? 1000 : 1)) : 60;
    const links = Array.from(menuNav.querySelectorAll('a[href]'));
    links.forEach((element, index) => {
      const state = {element, chars: [], layer: null, frame: 0, played: false, hadDecode: element.classList.contains('decode')};
      element.classList.add('decode');
      element.dataset.decodeReady = '';
      menuStates.set(element, state);
      play(state, index * stagger);
    });
  }
  function initMenuDecode() {
    if (!menuHeader || !menuNav) return;
    new MutationObserver(syncMenuDecode).observe(menuHeader, {attributes:true, attributeFilter:['class']});
    if (menuBreakpoint.addEventListener) menuBreakpoint.addEventListener('change', syncMenuDecode);
    else menuBreakpoint.addListener(syncMenuDecode);
    menuNav.addEventListener('focusin', event => {
      const state = menuStates.get(event.target.closest('a[href]'));
      if (state) finish(state);
    });
    syncMenuDecode();
  }
  // Hover-only CTA decode, with original link/button text left intact.
  const ctaSelector = '.btn-primary, .btn-secondary, .btn-hollow';
  const hoverQuery = matchMedia('(hover: hover) and (pointer: fine)');
  const hoverStates = new Map();
  function endHover(element) {
    const state = hoverStates.get(element);
    if (!state) return;
    finish(state);
    element.removeAttribute('data-decode-ready');
    element.removeAttribute('data-decode-state');
    if (!state.hadDecode) element.classList.remove('decode');
    hoverStates.delete(element);
  }
  function initHoverDecode() {
    document.addEventListener('pointerover', event => {
      const element = event.target.closest?.(ctaSelector);
      if (!element || !hoverQuery.matches || event.pointerType === 'touch' || paused() || document.hidden || element.matches(':disabled,[aria-disabled="true"]') || (event.relatedTarget instanceof Node && element.contains(event.relatedTarget)) || hoverStates.has(element)) return;
      const state = {element, chars: [], layer: null, frame: 0, played: false, hadDecode: element.classList.contains('decode')};
      element.classList.add('decode');
      element.dataset.decodeReady = '';
      hoverStates.set(element, state);
      play(state);
    });
    document.addEventListener('pointerout', event => {
      const element = event.target.closest?.(ctaSelector);
      if (element && !(event.relatedTarget instanceof Node && element.contains(event.relatedTarget))) endHover(element);
    });
    const stop = () => { if (!hoverQuery.matches) [...hoverStates.keys()].forEach(endHover); };
    if (hoverQuery.addEventListener) hoverQuery.addEventListener('change', stop);
    else hoverQuery.addListener(stop);
  }
  // Re-arm a heading only after an upward scroll moves it completely below
  // the viewport. Leaving through the top never re-arms a played heading.
  let previousDecodeScrollY = window.scrollY;
  let decodeScrollFrame = 0;
  function syncDecodeScroll() {
    decodeScrollFrame = 0;
    const scrollY = window.scrollY;
    const goingUp = scrollY < previousDecodeScrollY;
    previousDecodeScrollY = scrollY;
    if (!goingUp || paused() || document.hidden) return;
    const viewportBottom = window.innerHeight;
    for (const state of states.values()) {
      if (state.played && state.element.getBoundingClientRect().top >= viewportBottom && settings(state.element).replay) {
        reset(state);
      }
    }
  }
  function requestDecodeScroll() {
    if (!decodeScrollFrame) decodeScrollFrame = requestAnimationFrame(syncDecodeScroll);
  }
  function init() {
    const elements = document.querySelectorAll('.decode, .display-heading, .chapter h2, .footer-collaboration strong, .ev-card .ev-title h3, .hero h1, .footer-newsletter-content .stratops-newsletter h2, .scene-live .scene-label, .scene-title');
    elements.forEach(element => element.classList.add('decode'));
    elements.forEach(element => {
      if (element.matches(ctaSelector) || element.closest('#site-navigation') || states.has(element) || !collect(element).length) return;
      const state = {element, chars: [], layer: null, frame: 0, played: false, inView: false};
      states.set(element, state);
      element.dataset.decodeReady = '';
      // On a restored/deep-linked scroll position, headings already passed stay readable.
      if (paused() || element.getBoundingClientRect().bottom <= 0) finish(state); else reset(state);
      const threshold = settings(element).threshold;
      const observer = new IntersectionObserver(entries => {
        for (const entry of entries) {
          state.inView = entry.isIntersecting && entry.intersectionRatio >= threshold;
          if (paused()) { finish(state); continue; }
          if (state.inView && !state.played) play(state);
          // Keep completed headings intact when leaving either viewport edge.
          // The upward-scroll handler alone is responsible for re-arming.
        }
      }, {threshold: [0, threshold]});
      observer.observe(element);
    });
    previousDecodeScrollY = window.scrollY;
    window.addEventListener('scroll', requestDecodeScroll, {passive:true});
    initMenuDecode();
    initHoverDecode();
  }
  function syncMotion() {
    syncMenuDecode();
    if (paused() || document.hidden) [...hoverStates.keys()].forEach(endHover);
    for (const state of states.values()) {
      if (paused() || document.hidden) finish(state);
      // Preference/class changes must not reset offscreen headings.
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, {once:true});
  else init();
  if (reduced.addEventListener) reduced.addEventListener('change', syncMotion);
  else reduced.addListener(syncMotion);
  new MutationObserver(syncMotion).observe(root, {attributes:true, attributeFilter:['class']});
  document.addEventListener('visibilitychange', syncMotion);
  // Never leave a stale overlay after font or viewport geometry changes.
  const finishActive = () => {
    states.forEach(state => { if (state.layer) finish(state); });
    menuStates.forEach(state => { if (state.layer) finish(state); });
    [...hoverStates.keys()].forEach(endHover);
  };
  window.addEventListener('resize', finishActive, {passive:true});
  document.fonts?.addEventListener?.('loadingdone', finishActive);
})();
