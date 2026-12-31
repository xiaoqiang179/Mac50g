import { useLayoutEffect, useRef, useState } from "react";
import { Accordion } from "@base-ui/react/accordion";
import { Dialog } from "@base-ui/react/dialog";
import { Tabs } from "@base-ui/react/tabs";
import { MotionConfig, motion } from "motion/react";
import {
  ArrowDown, ArrowRight, ArrowUp, ArrowUpRight, ChevronDown, Download, Github,
  Globe, Maximize2, Menu, Minimize2, Moon, Sun, X,
} from "lucide-react";
import { zh, release, repository } from "./copy";
import { en } from "./english";
import icon from "./media/mac50g.png";
import workspaceEn from "./media/workspace-en.jpg";
import workspaceZh from "./media/workspace-zh.jpg";
import keyboardEn from "./media/qwerty-en.png";
import keyboardZh from "./media/qwerty-zh.png";
import hp50g from "./media/hp50g.jpg";
import hp48gx from "./media/hp48gx.jpg";
import equation from "./media/detail-equation.jpg";
import ranges from "./media/detail-window.jpg";
import plot from "./media/detail-plot.jpg";

// The entry point fixes the language for shared URLs, browser history, and screenshots.
const english = document.documentElement.lang === "en";
const t = english ? en : zh;
// The legacy English URL has an extra path component. Use the page's alternate link at either depth.
const otherPage = document.querySelector(`link[rel="alternate"][hreflang="${t.locale}"]`).href;
const workspace = english ? workspaceEn : workspaceZh;
const views = [
  { src: workspace, label: t.workspace, width: 2724, wide: true },
  { src: english ? keyboardEn : keyboardZh, label: t.keyboard, width: 2242, wide: true },
  { src: hp50g, label: "HP 50g", width: 1124, wide: false },
  { src: hp48gx, label: "HP 48GX", width: 1124, wide: false },
];
const steps = [equation, ranges, plot, workspace];
const ids = ["tour", "start", "faq"];

function Brand() {
  return <a className="brand inline-flex items-center gap-2" href="#top" aria-label={"Mac50g · " + t.home}>
    <img src={icon} alt="" width="35" height="35" />Mac50g
  </a>;
}

function ThemeButton() {
  const [light, setLight] = useState(document.documentElement.dataset.theme === "light");
  function toggle() {
    const theme = light ? "dark" : "light";
    document.documentElement.dataset.theme = theme;
    setLight(!light);
    try {
      localStorage.setItem("mac50g-theme", theme);
    } catch { /* Apply the change even when private browsing blocks storage. */ }
  }
  return <button className="icon-btn" onClick={toggle} aria-label={light ? t.dark : t.light}>
    {light ? <Moon /> : <Sun />}
  </button>;
}

function Header() {
  const [open, setOpen] = useState(false);
  return <header className="topbar rail relative flex items-center" onKeyDown={e => {
    if (e.key === "Escape") setOpen(false);
  }}>
    <Brand />
    <nav id="navigation" data-open={open} className="nav-links">
      {t.nav.map((name, i) =>
        <a key={name} href={"#" + ids[i]} onClick={() => setOpen(false)}>{name}</a>)}
      <a className="mobile-github" href={repository}>GitHub <ArrowUpRight /></a>
    </nav>
    <div className="nav-actions ml-auto flex items-center">
      <a href={repository} aria-label="GitHub" className="github inline-flex items-center gap-2">
        <Github /><span>GitHub</span>
      </a>
      <span className="divider" />
      <a className="language inline-flex items-center gap-1.5" lang={t.locale} hrefLang={t.locale} href={otherPage}>
        <Globe />{t.language}
      </a>
      <ThemeButton />
      <button className="icon-btn mobile-button" aria-label={t.menu} aria-controls="navigation"
        aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? <X /> : <Menu />}
      </button>
    </div>
  </header>;
}

function Modal({ trigger, title, large = false, children }) {
  return <Dialog.Root>
    {trigger}
    <Dialog.Portal>
      <Dialog.Backdrop className="backdrop" />
      <Dialog.Popup className={large ? "modal gallery-modal" : "modal"}>
        <div className="flex items-center justify-between gap-3">
          <Dialog.Title>{title}</Dialog.Title>
          <Dialog.Close className="icon-btn" aria-label={t.close}><X /></Dialog.Close>
        </div>
        {children}
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>;
}

function DownloadButton() {
  return <Modal title={t.get} trigger={
    <Dialog.Trigger className="button primary"><Download />{t.download}</Dialog.Trigger>
  }>
    <Dialog.Description className="system">{t.system} · Apple Silicon / Intel</Dialog.Description>
    <p>{t.stable}</p>
    <a href={release.dmg} className="button primary w-full"><Download />Mac50g {release.tag} · DMG</a>
    <a href={release.notes} className="text-link">{t.notes} <ArrowUpRight /></a>
    <hr />
    <p>{t.preview}</p>
    <a href={t.build} className="text-link">{t.source} <ArrowUpRight /></a>
  </Modal>;
}

function Viewer({ view }) {
  const viewport = useRef(null);
  const [zoomed, setZoomed] = useState(true);
  useLayoutEffect(() => {
    // Center the calculator on narrow screens so the printer and assistant are a swipe away.
    const el = viewport.current;
    el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
    el.scrollTop = 0;
  }, [zoomed]);

  return <>
    <div ref={viewport} className="viewer" tabIndex={0} data-zoomed={zoomed} data-wide={views[view].wide}>
      <img alt={t.images[view]} src={views[view].src} width={views[view].width} height="1810" />
    </div>
    <div className="flex items-center justify-between gap-2">
      <button className="text-link" onClick={() => setZoomed(!zoomed)}>
        {zoomed ? <Minimize2 /> : <Maximize2 />} {zoomed ? t.fit : t.expand}
      </button>
      <a className="text-link" href={views[view].src} target="_blank" rel="noreferrer">
        {t.original} <ArrowUpRight />
      </a>
    </div>
  </>;
}

function ProductGallery() {
  const [view, setView] = useState(0);
  return <section aria-label={t.views} className="showcase rail blueprint">
    <div className="gallery">
      <Modal large title={t.captions[view]} trigger={
        <Dialog.Trigger className="window-stage" aria-label={t.expand}>
          <img className="app-window" src={views[view].src} alt={t.images[view]}
            width={views[view].width} height="1810" fetchPriority="high" />
          <span className="zoom"><Maximize2 /></span>
        </Dialog.Trigger>
      }>
        <Viewer view={view} />
      </Modal>
      <div className="gallery-bar flex items-center justify-between gap-3">
        <p>{t.captions[view]}</p>
        <div className="view-picker flex" role="group" aria-label={t.views}>
          {views.map(({ label }, i) => <button key={label} aria-pressed={view === i}
            onClick={() => setView(i)}>{label}</button>)}
        </div>
      </div>
    </div>
  </section>;
}

function Tour() {
  const [step, setStep] = useState(0);
  return <section id="tour" className="rail chapter">
    <div className="section-heading">
      <h2>{t.tour}</h2>
      <p>{t.tourIntro}</p>
    </div>
    <Tabs.Root className="walkthrough" value={step} onValueChange={setStep} orientation="vertical">
      <Tabs.List className="step-list" aria-label={t.sectionLabel} activateOnFocus>
        {t.steps.map(([title, detail], i) =>
          <Tabs.Tab className="step" key={title} value={i}>
            <span className="index">0{i + 1}</span>
            <span>{title}</span>
            <ArrowRight className="ml-auto" />
            <span className="step-info">{detail}</span>
          </Tabs.Tab>)}
      </Tabs.List>
      {t.steps.map(([title, , alt], i) =>
        <Tabs.Panel key={title} value={i} className="step-panel blueprint">
          <motion.div initial={{ opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.24 }} className={i === 3 ? "print-area" : "lcd-area"}>
            <img src={steps[i]} loading="lazy" alt={alt} />
          </motion.div>
        </Tabs.Panel>)}
    </Tabs.Root>
  </section>;
}

function QuickStart() {
  return <section id="start" className="rail chapter">
    <div className="section-heading">
      <h2>{t.startTitle}</h2><p>{t.startIntro}</p>
    </div>
    <ol className="instructions">
      {t.start.map(([title, body], i) => <li key={title}>
        <span className="index">0{i + 1}</span>
        <h3>{title}</h3><p>{body}</p>
        {i === 0 && <a href={release.notes} className="text-link">Mac50g {release.tag}<ArrowUpRight /></a>}
        {i === 1 && <kbd>⌘ N</kbd>}
        {i === 2 && <div className="flex gap-1.5">
          {["2", "Yˣ", "1", "0", "ENTER"].map(k => <kbd key={k}>{k}</kbd>)}
        </div>}
      </li>)}
    </ol>
  </section>;
}

function FAQ() {
  return <section id="faq" className="rail chapter faq">
    <h2>{t.faqTitle}</h2>
    <Accordion.Root className="questions">
      {t.faqs.map(([q, a], i) =>
        <Accordion.Item key={q} className="question">
          <Accordion.Header>
            <Accordion.Trigger className="flex w-full items-center justify-between gap-4 text-left">
              {q} <ChevronDown />
            </Accordion.Trigger>
          </Accordion.Header>
          <Accordion.Panel className="answer">
            <p>{a}</p>
            {i === 1 && <a className="text-link" href={t.docs}>{t.guide}<ArrowUpRight /></a>}
          </Accordion.Panel>
        </Accordion.Item>)}
    </Accordion.Root>
  </section>;
}

export function App() {
  return <MotionConfig reducedMotion="user">
    <div id="top" className="page">
      <Header />
      <main>
        <section className="hero rail text-center">
          <h1>{t.title}</h1>
          <p>{t.intro}</p>
          <div className="hero-actions flex items-center justify-center gap-3">
            <DownloadButton />
            <a className="button" href="#start">{t.nav[1]}<ArrowDown /></a>
          </div>
        </section>
        <ProductGallery />
        <Tour />
        <QuickStart />
        <FAQ />
      </main>
      <footer className="rail flex flex-wrap items-center">
        <Brand />
        <a className="ml-auto" href={t.docs}>{t.guide}<ArrowUpRight /></a>
        <a href={repository + "/blob/main/COPYING"}>{t.license}<ArrowUpRight /></a>
        <a className="icon-btn" href="#top" aria-label={t.back}><ArrowUp /></a>
      </footer>
    </div>
  </MotionConfig>;
}
