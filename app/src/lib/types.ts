export type Screen =
  | "home"
  | "director"
  | "series"
  | "storyboard"
  | "scene"
  | "character"
  | "ad"
  | "script"
  | "templates"
  | "magic"
  | "generating"
  | "result"
  | "formats"
  | "voice"
  | "captions"
  | "projects"
  | "slideshow"
  | "text-to-video"
  | "music-library"
  | "billing"
  | "account"
  | "admin"
  | "autopost";

export type Mode = "Text → Video" | "Image → Video" | "Director";

export interface SceneData {
  id: number;
  name: string;
  desc: string;
  camera: string;
  motion: string;
  duration: string;
}

export interface ViewState {
  screen: Screen;
  prevScreen: Screen;
  mode: Mode;
  chat: 1 | 2;
  answerPicked: string | null;
  cam: string;
  adStyle: string;
  cap: string;
  voice: string;
  char: string;
  fmt: string[];
  sheet: boolean;
  prog: number;
  credits: string;
  activeSceneId: number;
  realJobId: string | null;
  realJobType: string | null;
  realProjectId: string | null;
  editProjectId: string | null;
  realPending: boolean;
  realStatusMessage: string | null;
  realResultUrl: string | null;
  realResultExpandedPrompt: string | null;
  realResultSeed: number | null;
  realError: string | null;
  // VIDORA Director: the idea typed on Home, and the ready-made posts for the finished advert.
  directorIdea: string;
  realPosts: import("./api").PlatformPosts | null;
  realResultJobId: string | null; // the job whose video the result screen shows (for re-filming a scene)
  accountSaved: boolean | null; // false: this device's automatic account has no email yet (show "Sign up"); null: not known yet
}
