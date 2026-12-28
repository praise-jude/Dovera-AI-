import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { Mode, Screen, ViewState } from "./types";
import * as api from "./api";
import type { SlideshowStyle } from "./api";
import { notifyGenerationDone } from "./notifications";

// Coming back from a Korapay checkout (?reference=...) opens Billing, which confirms the payment.
const backFromPayment = typeof window !== "undefined" && new URLSearchParams(window.location.search).has("reference");
// Back from connecting Facebook (?autopost=...) or the "post failed" email (?screen=autopost) opens Auto-post.
const openAutopost = typeof window !== "undefined" && (() => { const q = new URLSearchParams(window.location.search); return q.has("autopost") || q.get("screen") === "autopost"; })();
const initialState: ViewState = {
  screen: backFromPayment ? "billing" : openAutopost ? "autopost" : "home",
  prevScreen: "home",
  mode: "Director",
  chat: 1,
  answerPicked: null,
  cam: "Dolly Shot",
  adStyle: "Luxury",
  cap: "Bold Social",
  voice: "Amara",
  char: "Sarah",
  fmt: ["tiktok", "shorts"],
  sheet: false,
  prog: 0,
  credits: "…",
  activeSceneId: 2,
  realJobId: null,
  realJobType: null,
  realProjectId: null,
  editProjectId: null,
  realPending: false,
  realStatusMessage: null,
  realResultUrl: null,
  realResultExpandedPrompt: null,
  realResultSeed: null,
  directorIdea: "",
  realPosts: null,
  realResultJobId: null,
  accountSaved: null,
  realError: null,
};

interface Store extends ViewState {
  go: (screen: Screen) => void;
  back: () => void;
  setMode: (mode: Mode) => void;
  pickAnswer: (chip: string) => void;
  setCam: (cam: string) => void;
  setAdStyle: (style: string) => void;
  setCap: (cap: string) => void;
  setVoice: (voice: string) => void;
  setChar: (char: string) => void;
  toggleFmt: (id: string) => void;
  openSheet: () => void;
  closeSheet: () => void;
  confirmGenerate: () => void;
  openScene: (id: number) => void;
  startRealSlideshow: (opts: {
    projectName: string;
    photos: SlideshowPhotoInput[];
    durations: number[];
    music: File | null;
    musicAssetId?: string;
    musicVolume?: number;
    musicStartSec?: number;
    soundEffects?: { assetId: string; atSec: number; volume?: number }[];
    aspectRatio: "9:16" | "16:9" | "1:1";
    style: SlideshowStyle;
    titleText: string;
    endingText: string;
  }) => Promise<void>;
  setDirectorIdea: (idea: string) => void;
  setCredits: (credits: number) => void;
  startDirector: (input: api.DirectorRenderInput) => Promise<void>;
  startEpisode: (seriesId: string, input: api.EpisodeRenderInput) => Promise<void>;
  startRefilm: (input: { jobId: string; scene: number; shot: string; caption: string; voice: string }) => Promise<void>;
  startResize: (jobId: string, ratio: api.AdvertRatio) => Promise<void>;
  showJobResult: (jobId: string, resultAssetId: string) => void;
  setAccountSaved: (saved: boolean) => void;
  startTextToVideo: (opts: {
    projectName: string;
    prompt: string;
    negativePrompt?: string;
    ratio: api.TextToVideoRatio;
    duration: api.TextToVideoDuration;
    resolution?: api.AiVideoResolution;
    seed?: number;
  }) => Promise<void>;
  startImageToVideo: (opts: {
    projectName: string;
    prompt: string;
    negativePrompt?: string;
    image: File;
    duration: api.TextToVideoDuration;
    resolution?: api.AiVideoResolution;
    seed?: number;
  }) => Promise<void>;
  viewProjectResult: (projectId: string) => Promise<void>;
  exportInFormat: (aspectRatio: "9:16" | "16:9" | "1:1") => Promise<void>;
  startEditProject: (projectId: string) => void;
  clearEditProject: () => void;
  clearRealError: () => void;
}

// A photo to include in a slideshow render — either a fresh file that still
// needs uploading, or an asset that already exists on the server (from an
// edited/duplicated project) and just needs its id passed straight through.
export type SlideshowPhotoInput = { kind: "new"; file: File } | { kind: "existing"; assetId: string };

const StoreCtx = createContext<Store | null>(null);

// back-button target per screen, per README: "back button → Storyboard from Scene, otherwise Home"
function backTarget(screen: Screen): Screen {
  if (screen === "scene") return "storyboard";
  return "home";
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<ViewState>(initialState);
  const genTimer = useRef<number | null>(null);
  const pollTimer = useRef<number | null>(null);
  // Lets callbacks with an empty dependency array (defined once) read the
  // latest state for a one-off check before an async action, without
  // needing to be recreated on every state change just for that read.
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  const go = useCallback((screen: Screen) => {
    setState((s) => (s.screen === screen ? s : { ...s, prevScreen: s.screen, screen }));
  }, []);

  const back = useCallback(() => {
    setState((s) => ({ ...s, screen: backTarget(s.screen), prevScreen: s.screen }));
  }, []);

  const setMode = useCallback((mode: Mode) => setState((s) => ({ ...s, mode })), []);

  const pickAnswer = useCallback((chip: string) => {
    setState((s) => ({ ...s, answerPicked: chip, chat: 2 }));
  }, []);

  const setCam = useCallback((cam: string) => setState((s) => ({ ...s, cam })), []);
  const setAdStyle = useCallback((adStyle: string) => setState((s) => ({ ...s, adStyle })), []);
  const setCap = useCallback((cap: string) => setState((s) => ({ ...s, cap })), []);
  const setVoice = useCallback((voice: string) => setState((s) => ({ ...s, voice })), []);
  const setChar = useCallback((char: string) => setState((s) => ({ ...s, char })), []);
  const toggleFmt = useCallback((id: string) => {
    setState((s) => ({
      ...s,
      fmt: s.fmt.includes(id) ? s.fmt.filter((f) => f !== id) : [...s.fmt, id],
    }));
  }, []);

  const openSheet = useCallback(() => setState((s) => ({ ...s, sheet: true })), []);
  const closeSheet = useCallback(() => setState((s) => ({ ...s, sheet: false })), []);

  const openScene = useCallback((id: number) => {
    setState((s) => ({ ...s, activeSceneId: id, prevScreen: s.screen, screen: "scene" }));
  }, []);

  // Simulated flow: everything reachable through the original mockup's
  // Storyboard/Scene "Generate" CTA. No real backend involved.
  const confirmGenerate = useCallback(() => {
    setState((s) => ({
      ...s,
      sheet: false,
      prog: 0,
      realJobId: null,
      realPending: false,
      realError: null,
      realResultUrl: null,
      prevScreen: s.screen,
      screen: "generating",
    }));
  }, []);

  const clearRealError = useCallback(() => {
    setState((s) => ({ ...s, realError: null, realJobId: null }));
  }, []);

  // Sends Slideshow into "edit" mode for a past project — it reads
  // editProjectId once on mount, prefills its form from that project's last
  // completed render, then clears it. Submitting still always creates a
  // brand-new project, so the original is never touched.
  const startEditProject = useCallback((projectId: string) => {
    setState((s) => ({ ...s, editProjectId: projectId, prevScreen: s.screen, screen: "slideshow" }));
  }, []);

  const clearEditProject = useCallback(() => {
    setState((s) => ({ ...s, editProjectId: null }));
  }, []);

  // Opens a previously-generated project's video from the Projects screen —
  // no new job, just fetches the existing result asset.
  const viewProjectResult = useCallback(async (projectId: string) => {
    setState((s) => ({
      ...s,
      realResultUrl: null,
      realError: null,
      realProjectId: projectId,
      prevScreen: s.screen,
      screen: "result",
    }));
    try {
      await api.ensureAuth();
      const project = await api.getProject(projectId);
      const completedJob = project.jobs?.find((j) => j.status === "COMPLETED" && j.resultAssetId);
      if (!completedJob?.resultAssetId) {
        throw new Error("NO_RESULT");
      }
      const url = api.getAssetFileUrl(completedJob.resultAssetId);
      const dp = completedJob.params as unknown as api.DirectorJobParams | undefined;
      setState((s) => ({ ...s, realResultUrl: url, realJobType: completedJob.type, realResultJobId: completedJob.id, realPosts: dp?.director ? dp.posts ?? null : s.realPosts }));
    } catch {
      setState((s) => ({ ...s, screen: "projects", realError: null }));
    }
  }, []);

  // Re-renders the same source photos/music/style for the current project
  // in a different aspect ratio — reuses the last completed job's params
  // rather than asking the user to redo everything.
  const exportInFormat = useCallback(async (aspectRatio: "9:16" | "16:9" | "1:1") => {
    const projectId = stateRef.current.realProjectId;
    if (!projectId) return;
    setState((s) => ({
      ...s,
      prog: 0,
      realJobId: null,
      realPending: true,
      realError: null,
      realResultUrl: null,
      realStatusMessage: "Preparing export",
      prevScreen: s.screen,
      screen: "generating",
    }));
    try {
      await api.ensureAuth();
      const project = await api.getProject(projectId);
      const completedJob = project.jobs?.find((j) => j.status === "COMPLETED" && j.type === "SLIDESHOW_VIDEO");
      if (!completedJob) throw new Error("NO_SOURCE_JOB");

      const { job } = await api.createSlideshowJob(projectId, {
        ...(completedJob.params as api.SlideshowJobParams),
        aspectRatio,
      });
      setState((s) => ({ ...s, realProjectId: projectId, realJobId: job.id, realJobType: "SLIDESHOW_VIDEO", realPending: false }));
    } catch (err) {
      setState((s) => ({
        ...s,
        realPending: false,
        realError: err instanceof api.ApiError ? err.message : "Couldn't start that export. Please try again.",
      }));
    }
  }, []);

  // Real flow: Photo Slideshow, backed by the live API.
  const startRealSlideshow = useCallback(
    async (opts: {
      projectName: string;
      photos: SlideshowPhotoInput[];
      durations: number[];
      music: File | null;
      musicAssetId?: string;
      musicVolume?: number;
      musicStartSec?: number;
      soundEffects?: { assetId: string; atSec: number; volume?: number }[];
      aspectRatio: "9:16" | "16:9" | "1:1";
      style: SlideshowStyle;
      titleText: string;
      endingText: string;
    }) => {
      // realPending is set synchronously, before any await, so the fake
      // progress-timer effect (gated on screen==="generating") never gets a
      // window to start racing against the real upload/generate sequence
      // below — uploads take a second or two, plenty of time for a 260ms
      // fake tick to fire first if this only flipped once realJobId existed.
      setState((s) => ({
        ...s,
        prog: 0,
        realJobId: null,
        realPending: true,
        realError: null,
        realResultUrl: null,
        realStatusMessage: "Setting up your project",
        prevScreen: s.screen,
        screen: "generating",
      }));
      try {
        await api.ensureAuth();
        const project = await api.createProject(opts.projectName || "Untitled slideshow");

        // Order matters here — a mix of freshly-uploaded and already-existing
        // (from an edited project) photos must land in imageAssetIds in the
        // same order the user arranged them, regardless of which is which.
        const imageAssetIds: string[] = [];
        for (const photo of opts.photos) {
          if (photo.kind === "existing") {
            imageAssetIds.push(photo.assetId);
          } else {
            const asset = await api.uploadAsset(photo.file, { projectId: project.id });
            imageAssetIds.push(asset.id);
          }
        }
        // A library pick takes priority over a fresh upload if somehow both
        // are present (the UI only ever offers one or the other at a time).
        let musicAssetId: string | undefined = opts.musicAssetId;
        if (!musicAssetId && opts.music) {
          const asset = await api.uploadAsset(opts.music, { projectId: project.id, category: "MUSIC" });
          musicAssetId = asset.id;
        }

        const totalDur = opts.durations.reduce((a, b) => a + b, 0);
        const captions: { text: string; atSec: number; durationSec: number }[] = [];
        if (opts.titleText) {
          captions.push({ text: opts.titleText, atSec: 0.3, durationSec: Math.min(3, totalDur) });
        }
        if (opts.endingText) {
          captions.push({
            text: opts.endingText,
            atSec: Math.max(totalDur - 3, 0),
            durationSec: Math.min(3, totalDur),
          });
        }

        const { job } = await api.createSlideshowJob(project.id, {
          imageAssetIds,
          musicAssetId,
          musicVolume: opts.musicVolume,
          musicStartSec: opts.musicStartSec,
          soundEffects: opts.soundEffects,
          durations: opts.durations,
          aspectRatio: opts.aspectRatio,
          style: opts.style,
          captions: captions.length ? captions : undefined,
        });

        setState((s) => ({ ...s, realProjectId: project.id, realJobId: job.id, realJobType: "SLIDESHOW_VIDEO", realPending: false }));
      } catch (err) {
        setState((s) => ({
          ...s,
          realPending: false,
          realError: err instanceof api.ApiError ? err.message : "Couldn't start generation. Please try again.",
        }));
      }
    },
    []
  );

  const setDirectorIdea = useCallback((idea: string) => setState((s) => ({ ...s, directorIdea: idea })), []);
  const setCredits = useCallback((credits: number) => setState((s) => ({ ...s, credits: credits.toLocaleString() })), []);
  // The real balance from the server as soon as the app opens.
  useEffect(() => {
    api.ensureAuth().then(() => api.getAccount()).then((me) => { setCredits(me.credits); setState((s) => ({ ...s, accountSaved: !me.isDeviceAccount })); }).catch(() => {});
  }, [setCredits]);
  const setAccountSaved = useCallback((saved: boolean) => setState((s) => ({ ...s, accountSaved: saved })), []);
  // VIDORA Director: credits are taken by the server before filming and given back for any scene that fails.
  const startDirector = useCallback(async (input: api.DirectorRenderInput) => {
    setState((s) => ({ ...s, prog: 0, realJobId: null, realPending: true, realError: null, realResultUrl: null, realResultExpandedPrompt: null, realResultSeed: null, realPosts: input.posts ?? null, realStatusMessage: "Sending your scenes", prevScreen: s.screen, screen: "generating" }));
    try {
      await api.ensureAuth();
      const { job, projectId } = await api.renderDirector(input);
      setState((s) => ({ ...s, realProjectId: projectId, realJobId: job.id, realJobType: "TEXT_TO_VIDEO", realPending: false }));
    } catch (err) {
      setState((s) => ({ ...s, realPending: false, realError: err instanceof api.ApiError ? err.message : "Couldn't start your advert. Please try again." }));
    }
  }, []);

  // A series episode: filmed like a Director advert, with the cast's faces and voices.
  const startEpisode = useCallback(async (seriesId: string, input: api.EpisodeRenderInput) => {
    setState((s) => ({ ...s, prog: 0, realJobId: null, realPending: true, realError: null, realResultUrl: null, realResultExpandedPrompt: null, realResultSeed: null, realPosts: input.posts ?? null, realStatusMessage: `Sending Part ${input.part}`, prevScreen: s.screen, screen: "generating" }));
    try {
      await api.ensureAuth();
      const { job, projectId } = await api.renderEpisode(seriesId, input);
      setState((s) => ({ ...s, realProjectId: projectId, realJobId: job.id, realJobType: "TEXT_TO_VIDEO", realPending: false }));
    } catch (err) {
      setState((s) => ({ ...s, realPending: false, realError: err instanceof api.ApiError ? err.message : "Couldn't start this episode. Please try again." }));
    }
  }, []);

  // Re-film one scene: a new version of the same advert, made in the same project.
  const startRefilm = useCallback(async (input: { jobId: string; scene: number; shot: string; caption: string; voice: string }) => {
    setState((s) => ({ ...s, prog: 0, realJobId: null, realPending: true, realError: null, realResultUrl: null, realResultExpandedPrompt: null, realResultSeed: null, realStatusMessage: `Re-filming scene ${input.scene + 1}`, prevScreen: "result", screen: "generating" }));
    try {
      await api.ensureAuth();
      const { job, projectId } = await api.refilmDirector(input);
      setState((s) => ({ ...s, realProjectId: projectId, realJobId: job.id, realJobType: "TEXT_TO_VIDEO", realPending: false }));
    } catch (err) {
      setState((s) => ({ ...s, realPending: false, realError: err instanceof api.ApiError ? err.message : "Couldn't start re-filming. Please try again." }));
    }
  }, []);

  // Another size of a finished advert (free). If that size is already made, it is simply shown.
  const showJobResult = useCallback((jobId: string, resultAssetId: string) => {
    setState((s) => ({ ...s, realResultUrl: api.getAssetFileUrl(resultAssetId), realResultJobId: jobId, realJobType: "TEXT_TO_VIDEO", screen: "result" }));
  }, []);
  const startResize = useCallback(async (jobId: string, ratio: api.AdvertRatio) => {
    const name = ratio === "9:16" ? "tall" : ratio === "1:1" ? "square" : "wide";
    setState((s) => ({ ...s, prog: 0, realJobId: null, realPending: true, realError: null, realResultUrl: null, realResultExpandedPrompt: null, realResultSeed: null, realStatusMessage: `Making the ${name} version`, prevScreen: "result", screen: "generating" }));
    try {
      await api.ensureAuth();
      const { job, projectId } = await api.resizeDirector(jobId, ratio);
      if (job.status === "COMPLETED" && job.resultAssetId) {
        setState((s) => ({ ...s, realProjectId: projectId, realPending: false, realResultUrl: api.getAssetFileUrl(job.resultAssetId!), realResultJobId: job.id, realJobType: "TEXT_TO_VIDEO", screen: "result" }));
        return;
      }
      setState((s) => ({ ...s, realProjectId: projectId, realJobId: job.id, realJobType: "TEXT_TO_VIDEO", realPending: false }));
    } catch (err) {
      setState((s) => ({ ...s, realPending: false, realError: err instanceof api.ApiError ? err.message : "Couldn't make that size. Please try again." }));
    }
  }, []);

  const startTextToVideo = useCallback(
    async (opts: {
      projectName: string;
      prompt: string;
      negativePrompt?: string;
      ratio: api.TextToVideoRatio;
      duration: api.TextToVideoDuration;
      resolution?: api.AiVideoResolution;
      seed?: number;
    }) => {
      setState((s) => ({
        ...s,
        prog: 0,
        realJobId: null,
        realPending: true,
        realError: null,
        realResultUrl: null,
        realResultExpandedPrompt: null,
        realResultSeed: null,
        realStatusMessage: "Sending your prompt",
        prevScreen: s.screen,
        screen: "generating",
      }));
      try {
        await api.ensureAuth();
        const project = await api.createProject(opts.projectName || "Untitled prompt video");
        const { job } = await api.createTextToVideoJob(project.id, {
          prompt: opts.prompt,
          negativePrompt: opts.negativePrompt,
          ratio: opts.ratio,
          duration: opts.duration,
          resolution: opts.resolution,
          seed: opts.seed,
        });
        setState((s) => ({ ...s, realProjectId: project.id, realJobId: job.id, realJobType: "TEXT_TO_VIDEO", realPending: false }));
      } catch (err) {
        setState((s) => ({
          ...s,
          realPending: false,
          realError: err instanceof api.ApiError ? err.message : "Couldn't start generation. Please try again.",
        }));
      }
    },
    []
  );

  // Image-to-video: uploads the chosen photo first (so the worker has a
  // real asset it can build an authenticated fetch URL for), then starts
  // the job exactly like text-to-video from there.
  const startImageToVideo = useCallback(
    async (opts: {
      projectName: string;
      prompt: string;
      negativePrompt?: string;
      image: File;
      duration: api.TextToVideoDuration;
      resolution?: api.AiVideoResolution;
      seed?: number;
    }) => {
      setState((s) => ({
        ...s,
        prog: 0,
        realJobId: null,
        realPending: true,
        realError: null,
        realResultUrl: null,
        realResultExpandedPrompt: null,
        realResultSeed: null,
        realStatusMessage: "Uploading your photo",
        prevScreen: s.screen,
        screen: "generating",
      }));
      try {
        await api.ensureAuth();
        const project = await api.createProject(opts.projectName || "Untitled photo animation");
        const imageAsset = await api.uploadAsset(opts.image, { projectId: project.id });
        const { job } = await api.createImageToVideoJob(project.id, {
          prompt: opts.prompt,
          negativePrompt: opts.negativePrompt,
          imageAssetId: imageAsset.id,
          duration: opts.duration,
          resolution: opts.resolution,
          seed: opts.seed,
        });
        setState((s) => ({ ...s, realProjectId: project.id, realJobId: job.id, realJobType: "IMAGE_TO_VIDEO", realPending: false }));
      } catch (err) {
        setState((s) => ({
          ...s,
          realPending: false,
          realError: err instanceof api.ApiError ? err.message : "Couldn't start generation. Please try again.",
        }));
      }
    },
    []
  );

  // Fake progress driver — only runs when there's no real job in flight.
  useEffect(() => {
    if (state.screen !== "generating" || state.realJobId || state.realPending) return;
    genTimer.current = window.setInterval(() => {
      setState((s) => {
        if (s.screen !== "generating" || s.realJobId || s.realPending) return s;
        const next = Math.min(100, s.prog + 9);
        if (next >= 100) {
          if (genTimer.current) window.clearInterval(genTimer.current);
          return { ...s, prog: 100, credits: "1,199", screen: "result", prevScreen: "generating" };
        }
        return { ...s, prog: next };
      });
    }, 260);
    return () => {
      if (genTimer.current) window.clearInterval(genTimer.current);
    };
  }, [state.screen, state.realJobId, state.realPending]);

  // The "your video is ready" email links to /?project=<id>: open that video straight away (on another device, after
  // logging in, the project list opens instead if this account doesn't have it).
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("project");
    if (!id || !/^[a-z0-9]{10,40}$/i.test(id)) return;
    window.history.replaceState(null, "", window.location.pathname);
    void viewProjectResult(id);
  }, [viewProjectResult]);

  // Real progress driver — polls the live job while one is in flight.
  useEffect(() => {
    if (!state.realJobId) return;
    const jobId = state.realJobId;
    let cancelled = false;

    const tick = async () => {
      try {
        const job = await api.getJob(jobId);
        if (cancelled) return;
        if (job.status === "COMPLETED" && job.resultAssetId) {
          const url = api.getAssetFileUrl(job.resultAssetId);
          if (cancelled) return;
          const me = await api.getMe().catch(() => null);
          const aiParams = job.params as { expandedPrompt?: string; resultSeed?: number } | undefined;
          setState((s) => ({
            ...s,
            prog: 100,
            realResultUrl: url,
            realResultExpandedPrompt: aiParams?.expandedPrompt ?? null,
            realResultSeed: aiParams?.resultSeed ?? null,
            realJobType: job.type,
            realResultJobId: job.id,
            credits: me ? me.credits.toLocaleString() : s.credits,
            screen: "result",
            prevScreen: "generating",
          }));
          void notifyGenerationDone({ success: true, title: "Your video is ready", body: "VIDORA finished generating — tap to view it." });
          return;
        }
        if (job.status === "FAILED") {
          setState((s) => ({ ...s, realError: job.error || "Generation failed. Your project is safe." }));
          void notifyGenerationDone({ success: false, title: "Generation failed", body: job.error || "Your project is safe — please try again." });
          return;
        }
        setState((s) => ({ ...s, prog: job.progress, realStatusMessage: job.statusMessage }));
        pollTimer.current = window.setTimeout(tick, 1000);
      } catch {
        if (!cancelled) {
          setState((s) => ({ ...s, realError: "Lost connection while generating. Please try again." }));
        }
      }
    };

    tick();
    return () => {
      cancelled = true;
      if (pollTimer.current) window.clearTimeout(pollTimer.current);
    };
  }, [state.realJobId]);

  const value: Store = {
    ...state,
    go,
    back,
    setMode,
    pickAnswer,
    setCam,
    setAdStyle,
    setCap,
    setVoice,
    setChar,
    toggleFmt,
    openSheet,
    closeSheet,
    confirmGenerate,
    openScene,
    startRealSlideshow,
    startTextToVideo,
    setDirectorIdea,
    setCredits,
    startDirector,
    startEpisode,
    startRefilm,
    startResize,
    showJobResult,
    setAccountSaved,
    startImageToVideo,
    viewProjectResult,
    exportInFormat,
    startEditProject,
    clearEditProject,
    clearRealError,
  };

  return <StoreCtx.Provider value={value}>{children}</StoreCtx.Provider>;
}

export function useStore(): Store {
  const ctx = useContext(StoreCtx);
  if (!ctx) throw new Error("useStore must be used within StoreProvider");
  return ctx;
}
