// Only reviewed public artwork belongs here; never expose a WordPress backup directory.
export const blogMedia = [
  {
    id: "pwa-featured",
    src: "/blog-media/pwa-featured",
    file: "pwa-featured.jpg",
    label: "Progressive web apps — featured artwork",
    wordpressPath:
      "/wp-content/uploads/2025/04/Top-UI-UX-Design-Trends-in-2025-To-Follow-1.jpg",
  },
  {
    id: "gemini-types",
    src: "/blog-media/gemini-types",
    file: "gemini-types.jpg",
    label: "Gemini model sizes — reviewed WordPress artwork",
    wordpressPath:
      "/wp-content/uploads/2023/12/Gemini-three-different-type.jpg",
  },
  {
    id: "multimodal",
    src: "/blog-media/multimodal",
    file: "multimodal.jpg",
    label: "Multimodal comparison — reviewed WordPress artwork",
    wordpressPath: "/wp-content/uploads/2023/12/Multimodal.jpg",
  },
  {
    id: "frontend-blueprint",
    src: "/blog-media/frontend-blueprint",
    file: "frontend-blueprint.jpg",
    label: "Responsive frontend blueprint — reviewed WordPress artwork",
    wordpressPath:
      "/wp-content/uploads/2023/12/The-Blueprint-for-User-Friendly-Frontend-UI-UX-Design-1.jpg",
  },
] as const;
