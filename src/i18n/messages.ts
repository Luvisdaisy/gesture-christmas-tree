/**
 * i18n/messages.ts
 * ------------------------------------------------------------------
 * 唯一的中英文文案源。
 *
 * 约定：
 * - 键名用「域.用途」的扁平命名（`hud.upload`、`hand.error.timeout`），
 *   扁平结构便于 grep，也让 `MessageKey` 是一个可直接做联合类型的字符串字面量。
 * - 中文是基准表（`zh`），英文表必须实现同一套键（`Record<MessageKey, string>`），
 *   少写一条就是编译错误，不会出现"英文界面漏一句中文"。
 * - 占位符统一 `{name}`，由 `translate()` 做替换；数字/名字都走 {@link MessageParams}。
 * - 这个文件是纯 TS（无 JSX），Astro 的 frontmatter 也会直接 import 它，
 *   所以加载屏之类的静态 HTML 文案同样只有这一处来源。
 */

export type Lang = "zh" | "en";

/** 占位符参数，例如 `{ count: 3 }` 对应模板里的 `{count}` */
export type MessageParams = Record<string, string | number>;

/** 运行时消息：只存"键 + 参数"，真正显示时才翻译 —— 切语言时已显示的报错也会跟着变 */
export type MessageDescriptor = {
  key: MessageKey;
  params?: MessageParams;
};

export const LANGUAGES = ["zh", "en"] as const;

/** 用户没选过语言时用中文 */
export const DEFAULT_LANG: Lang = "zh";

/** localStorage 键名；index.astro 里的预置脚本读的是同一个键 */
export const LANG_STORAGE_KEY = "xmas-lang";

/** 切换器上显示的标签：语言名用各自的语言写，别翻译 */
export const LANG_LABEL: Record<Lang, string> = {
  zh: "中文",
  en: "EN",
};

/** 写进 `<html lang>` 的 BCP 47 值 */
export const LANG_HTML: Record<Lang, string> = {
  zh: "zh-CN",
  en: "en",
};

export function isLang(value: unknown): value is Lang {
  return value === "zh" || value === "en";
}

/* ------------------------------------------------------------------ */
/* 中文（基准表）                                                      */
/* ------------------------------------------------------------------ */
const zh = {
  /* ---------------- 品牌区 ---------------- */
  "brand.script": "Merry Christmas",
  "brand.editHint": "点击修改昵称",
  "brand.inputLabel": "编辑昵称",

  /* ---------------- 页面外壳（index.astro） ---------------- */
  "page.title": "ChristmasTree",
  "page.description":
    "45,000 粒子的 3D 光影圣诞树与照片画廊：张开五指回到圣诞树，握拳让照片铺成水平画廊，只伸食指悬停即可放大查看。",
  "page.ogDescription": "45,000 粒子 · 手势画廊 · 照片聚焦",
  "page.noscript": "这场圣诞树需要 JavaScript 与 WebGL 才能点亮。",
  "boot.loading": "点亮中",

  /* ---------------- 语言切换 ---------------- */
  "lang.switchLabel": "切换语言",
  "lang.toZh": "切换到中文",
  "lang.toEn": "切换到英文",

  /* ---------------- HUD：按钮 / 提示 ---------------- */
  "hud.camera.show": "呼出摄像头预览",
  "hud.camera.hide": "隐藏摄像头预览",
  "hud.upload": "上传照片",
  "hud.guide": "指引",
  "hud.github": "圣诞树 GitHub 仓库（新标签页打开）",
  "hud.homepage": "作者个人主页（新标签页打开）",
  "hud.view": "手动切换",
  "hud.tree": "圣诞树",
  "hud.gallery": "画廊",
  "hud.speed": "调速",
  "hud.resetSpeed": "恢复默认",
  "hud.rotationSpeed": "旋转速度",
  "hud.gallerySpeed": "画廊速度",
  "hud.selectedCount": "已选 {count}/{max}",
  "video.open": "录视频",
  "video.title": "制作 10 秒短片",
  "video.music": "选择配乐",
  "video.listen": "试听 {name}",
  "video.pause": "停止试听 {name}",
  "video.quality": "画质",
  "video.hd": "高清",
  "video.fullHD": "超清",
  "video.orientation": "画面方向",
  "video.portrait": "竖屏",
  "video.landscape": "横屏",
  "video.auto": "纯音乐",
  "video.hands": "自己做动作",
  "video.autoHint": "圣诞树随音乐自动聚散和变速，无需摄像头。",
  "video.privacy": "摄像头仅用于手势识别，不会录入成片。跟着提示张掌或握拳；不录麦克风。",
  "video.musicRights": "版权说明：本项目尚未取得以下配乐的授权，每首仅截取 10 秒；时长不代表免责。如权利人认为侵权，请联系项目方下架或删除相关音频。作者主页：",
  "video.douyinAuthor": "抖音作者主页",
  "video.neteaseAuthor": "网易云音乐作者主页",
  "video.start": "开始录制",
  "video.preparing": "正在准备录制…",
  "video.live": "录制短片",
  "video.openPalm": "张开五指 · 聚拢",
  "video.fist": "握拳 · 散开",
  "video.preview": "视频预览",
  "video.close": "关闭视频窗口",
  "video.retake": "重新录制",
  "video.download": "下载 {format}",
  "video.shareError": "无法分享，请下载视频后再发送。",
  "video.error": "录制失败，请检查配乐和设备后重试。",
  "video.unsupported": "当前浏览器不支持视频录制，请使用最新版 Chrome 或 Safari。",
  "video.interrupted": "录制已中断，请保持页面在前台并重试。",
  "poster.open": "生成海报",
  "poster.title": "海报预览",
  "poster.close": "关闭海报预览",
  "poster.reselect": "重选照片",
  "poster.hint": "最多 {max} 张，重选会替换树上的照片。照片仅在本机处理。",
  "poster.loading": "正在生成海报…",
  "poster.error": "海报生成失败，请重试。",
  "poster.invalid": "请选择可读取的图片，单张不超过 20 MB。",
  "poster.download": "下载海报",
  "poster.share": "系统分享",
  "poster.shareError": "无法分享，请下载海报后再发送。",
  "hud.clear": "清空",
  "hud.cancel": "取消",
  "hud.retry": "重试",
  "hud.closeCamera": "关闭摄像头",
  "hud.hidePreview": "隐藏预览",
  "hud.removePhoto": "移除 {name}",
  "hud.loadingHint": "场景可以先照常玩，准备好后手势自动生效",
  "hud.deniedHint": "在地址栏允许摄像头后点重试",
  "hud.errorHint": "检查网络后点重试，已下载的部分不会重复下载",

  /* ---------------- 手势状态 / 姿态角标 ---------------- */
  "status.idle": "手势未开启",
  "status.loading": "正在启动…",
  "status.running": "手势已就绪",
  "status.denied": "摄像头被拒绝",
  "status.error": "手势不可用",

  "pose.OPEN": "张掌",
  "pose.FIST": "握拳",
  "pose.POINT": "食指",
  "pose.OTHER": "—",
  "pose.NONE": "待机",

  /* ---------------- 指引卡 ---------------- */
  "guide.title": "玩法指引",
  "guide.nickname.placeholder": "昵称（可留空）",
  "guide.nickname.label": "昵称",
  "guide.nickname.save": "保存",
  "guide.nickname.hint": "留空则左上角不显示昵称",
  "guide.rule.open": "张开五指：照片回到圣诞树四周，场景恢复自转",
  "guide.rule.fist": "握拳：照片聚成水平画廊，并自动轮播",
  "guide.rule.point": "伸食指放大最近的照片，张掌或握拳退出",
  "guide.manual": "上传照片后，无需摄像头即可切换圣诞树和画廊。画廊会接着上次的位置播放。",
  "guide.poster": "用照片和昵称制作圣诞海报，可下载或分享。",
  "guide.video": "选配乐录制 10 秒短片。可自动演出或跟做手势；手势模式摄像头仅用于识别，不会录入成片。",
  "guide.privacy": "照片仅在本机处理；手势模式摄像头画面仅用于识别，不录入成片。",
  "guide.done": "完成",
  "guide.enable": "开启手势控制",
  "guide.later": "先看看",
  "guide.downloadNote": "首次开启需下载约 11MB 手势模型，之后会缓存 30 天",

  /* ---------------- 运行时消息（useHandGestures 写入 bus） ---------------- */
  "hand.message.closed": "已关闭摄像头",
  "hand.message.requestingCamera": "正在请求摄像头…",
  "hand.message.preparingModel": "正在准备手势模型…",
  "hand.message.downloading": "正在下载手势模型 {percent}%",
  "hand.message.ready": "手势已就绪",
  "hand.message.denied": "摄像头权限被拒绝，可在地址栏重新允许后点击重试",

  "hand.error.timeout": "手势模型下载超时（首次需要约 11MB），请检查网络后重试",
  "hand.error.model": "手势模型加载失败，请重试；仍不行可换用最新版 Chrome / Safari",
  "hand.error.network": "手势模型下载失败，可能是网络不稳定，请稍后重试",
  "hand.error.unsupportedBrowser": "当前浏览器无法运行手势模型，建议换用最新版 Chrome / Safari",
  "hand.error.noCameraApi": "当前浏览器不支持摄像头访问",
  "hand.error.unknown": "手势不可用：{detail}",
} as const;

/** 所有可用键：写成字面量联合类型，写错键名会直接编译报错 */
export type MessageKey = keyof typeof zh;

/* ------------------------------------------------------------------ */
/* 英文（必须与中文一一对齐）                                          */
/* ------------------------------------------------------------------ */
const en: Record<MessageKey, string> = {
  "brand.script": "Merry Christmas",
  "brand.editHint": "Click to edit your name",
  "brand.inputLabel": "Edit nickname",

  "page.title": "ChristmasTree",
  "page.description":
    "A 3D Christmas tree of 45,000 glowing particles, ringed by your own photos. Open your palm to return to the tree, make a fist to spread the photos into a horizontal gallery, or point to zoom in.",
  "page.ogDescription": "45,000 particles · gesture gallery · photo focus",
  "page.noscript": "This tree needs JavaScript and WebGL to light up.",
  "boot.loading": "lighting up",

  "lang.switchLabel": "Language",
  "lang.toZh": "Switch to Chinese",
  "lang.toEn": "Switch to English",

  "hud.camera.show": "Show camera preview",
  "hud.camera.hide": "Hide camera preview",
  "hud.upload": "Upload photos",
  "hud.guide": "Guide",
  "hud.github": "Christmas Tree GitHub repository (opens in a new tab)",
  "hud.homepage": "Author’s homepage (opens in a new tab)",
  "hud.view": "Switch views",
  "hud.tree": "Tree",
  "hud.gallery": "Gallery",
  "hud.speed": "Speed",
  "hud.resetSpeed": "Reset",
  "hud.rotationSpeed": "Rotation speed",
  "hud.gallerySpeed": "Gallery speed",
  "hud.selectedCount": "{count}/{max} photos",
  "video.open": "Video",
  "video.title": "Make a 10-second video",
  "video.music": "Choose a soundtrack",
  "video.listen": "Play {name}",
  "video.pause": "Stop playing {name}",
  "video.quality": "Resolution",
  "video.hd": "HD",
  "video.fullHD": "Full HD",
  "video.orientation": "Orientation",
  "video.portrait": "Portrait",
  "video.landscape": "Landscape",
  "video.auto": "Music only",
  "video.hands": "Use gestures",
  "video.autoHint": "The tree moves to the beat automatically. No camera needed.",
  "video.privacy": "The camera is used only for gesture recognition; it is not included in the recorded video. Follow the palm and fist cues. No microphone audio is recorded.",
  "video.musicRights": "Copyright notice: This project has not obtained licenses for the soundtracks below; only 10 seconds of each track is excerpted. The duration does not remove licensing obligations. If a rights holder believes this infringes their rights, please contact the project team to have the audio taken down or deleted. Creator homepages:",
  "video.douyinAuthor": "Douyin creator homepage",
  "video.neteaseAuthor": "NetEase Cloud Music creator homepage",
  "video.start": "Start recording",
  "video.preparing": "Getting ready…",
  "video.live": "Recording",
  "video.openPalm": "Open palm · Gather",
  "video.fist": "Make a fist · Scatter",
  "video.preview": "Video preview",
  "video.close": "Close video dialog",
  "video.retake": "Record again",
  "video.download": "Download {format}",
  "video.shareError": "Sharing failed. Download the video to send it instead.",
  "video.error": "Recording failed. Check the music and your device, then try again.",
  "video.unsupported": "Video recording is unavailable. Try the latest Chrome or Safari.",
  "video.interrupted": "Recording interrupted. Keep this tab visible and try again.",
  "poster.open": "Make poster",
  "poster.title": "Poster preview",
  "poster.close": "Close poster preview",
  "poster.reselect": "Reselect photos",
  "poster.hint": "Choose up to {max} new photos to replace those on the tree. Photos stay on your device.",
  "poster.loading": "Creating your poster…",
  "poster.error": "Couldn’t create your poster. Please try again.",
  "poster.invalid": "Choose a readable image up to 20 MB.",
  "poster.download": "Download poster",
  "poster.share": "Share",
  "poster.shareError": "Sharing failed. Download your poster to send it instead.",
  "hud.clear": "Clear",
  "hud.cancel": "Cancel",
  "hud.retry": "Retry",
  "hud.closeCamera": "Turn off camera",
  "hud.hidePreview": "Hide preview",
  "hud.removePhoto": "Remove {name}",
  "hud.loadingHint": "The scene stays usable — gestures switch on once it's ready",
  "hud.deniedHint": "Allow the camera in the address bar, then retry",
  "hud.errorHint": "Check your connection — downloads resume where they left off",

  "status.idle": "Gestures off",
  "status.loading": "Starting…",
  "status.running": "Gestures ready",
  "status.denied": "Camera blocked",
  "status.error": "Gestures unavailable",

  "pose.OPEN": "palm",
  "pose.FIST": "fist",
  "pose.POINT": "point",
  "pose.OTHER": "—",
  "pose.NONE": "idle",

  "guide.title": "How to play",
  "guide.nickname.placeholder": "Nickname (optional)",
  "guide.nickname.label": "Nickname",
  "guide.nickname.save": "Save",
  "guide.nickname.hint": "Leave empty to hide the nickname",
  "guide.rule.open": "Open palm: photos return around the tree and it spins again",
  "guide.rule.fist": "Fist: photos line up into a horizontal gallery and auto-scroll",
  "guide.rule.point": "Point to enlarge the nearest photo. Open your palm or make a fist to exit.",
  "guide.manual": "Add photos, then tap Tree or Gallery. No camera needed. The gallery resumes where you left off.",
  "guide.poster": "Save or share a Christmas poster with your photos and name.",
  "guide.video": "Choose music for a 10-second clip. Use automatic playback or follow gesture cues; in gesture mode, the camera is used only for recognition and is not recorded.",
  "guide.privacy": "Photos are processed on this device. In gesture mode, camera footage is used only for recognition and is not included in the recording.",
  "guide.done": "Done",
  "guide.enable": "Enable gestures",
  "guide.later": "Just looking",
  "guide.downloadNote": "First run downloads an 11MB hand model, then caches it for 30 days",

  "hand.message.closed": "Camera turned off",
  "hand.message.requestingCamera": "Requesting camera access…",
  "hand.message.preparingModel": "Preparing the hand model…",
  "hand.message.downloading": "Downloading hand model {percent}%",
  "hand.message.ready": "Gestures ready",
  "hand.message.denied": "Camera permission was denied — allow it in the address bar and retry",

  "hand.error.timeout":
    "The hand model download timed out (about 11MB on first run). Check your connection and retry",
  "hand.error.model":
    "The hand model failed to load. Retry, or try the latest Chrome / Safari",
  "hand.error.network":
    "The hand model download failed — the connection may be unstable, please retry later",
  "hand.error.unsupportedBrowser":
    "This browser can't run the hand model — try the latest Chrome / Safari",
  "hand.error.noCameraApi": "This browser doesn't support camera access",
  "hand.error.unknown": "Gesture unavailable: {detail}",
};

export const messages: Record<Lang, Record<MessageKey, string>> = { zh, en };

/** 模板占位符替换；缺参数时原样保留 `{name}`，方便发现漏传 */
export function translate(
  lang: Lang,
  key: MessageKey,
  params?: MessageParams,
): string {
  const template = messages[lang]?.[key] ?? messages[DEFAULT_LANG][key] ?? key;
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name];
    return value === undefined || value === null ? match : String(value);
  });
}

/** 两个消息描述符是否等价（bus 轮询时用来避免无意义的重渲染） */
export function sameMessage(
  a: MessageDescriptor | null,
  b: MessageDescriptor | null,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (a.key !== b.key) return false;
  const pa = a.params;
  const pb = b.params;
  if (!pa || !pb) return pa === pb;
  const keys = Object.keys(pa);
  if (keys.length !== Object.keys(pb).length) return false;
  return keys.every((k) => pa[k] === pb[k]);
}
