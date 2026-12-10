export const blogArticleStyles = `
.blog-missing-image.blog-image-placeholder{aspect-ratio:16/9;min-height:120px;display:grid;place-items:center;border:1px dashed #b8becd;border-radius:12px;background:#f5f6fa;color:#667085;font:14px sans-serif;}
.blog-checklist{list-style:none!important;padding-left:0!important}.blog-checklist li{display:flex;gap:10px}.blog-table-scroll{max-width:100%;overflow-x:auto}.blog-table-scroll table{width:100%;border-collapse:collapse}.blog-table-scroll th,.blog-table-scroll td{border:1px solid #d3d7e5;padding:10px;text-align:left}.blog-table-scroll th{background:#efedff}.layout-showcase img{aspect-ratio:16/9;object-fit:contain;background:#f7f8fc}
.blog-article{font:16px/1.85 var(--font-geist-sans,system-ui),Arial,sans-serif;color:#101820;overflow-wrap:anywhere}
.blog-article article{max-width:760px;margin:auto}
.blog-article h1{font-size:clamp(2rem,5vw,3rem);line-height:1.2;font-weight:650;margin:1rem 0}
.blog-article h2,.blog-article h3,.blog-article h4{font-size:1.6rem;line-height:1.35;font-weight:600;margin:2rem 0 1rem}
.blog-article h3{font-size:1.3rem}.blog-article h4{font-size:1.125rem}.blog-article p,.blog-article figure{margin:1rem 0}
.blog-article a{color:#1800ff;text-decoration:underline}.blog-article img{max-width:100%;height:auto;border-radius:12px}
.blog-article ul{list-style:disc;padding-left:1.5rem}.blog-article ol{list-style:decimal;padding-left:1.5rem}
.blog-article blockquote{border-left:3px solid #1800ff;padding-left:1.2rem}
.blog-article cite,.blog-article figcaption{color:#555;font-size:.875rem}
.blog-article .blog-cta{display:inline-block;border:1px solid #1800ff;border-radius:8px;padding:.6rem 1.2rem;text-decoration:none}
.blog-article .blog-cta.primary{background:#1800ff;color:white}
.blog-post-header,.blog-featured{max-width:760px;margin:0 auto 2rem}
.blog-section{margin:1rem auto;border-radius:12px;box-sizing:border-box}
.blog-section.width-article{max-width:760px}.blog-section.width-wide{max-width:1120px}.blog-section.width-full{max-width:100%}
.blog-section.spacing-compact{padding:12px}.blog-section.spacing-comfortable{padding:24px}.blog-section.spacing-spacious{padding:48px}
.blog-section.background-plain{background:white}.blog-section.background-muted{background:#f1f4f9}.blog-section.background-brand{background:#edf1ff}
.blog-section.background-dark{background:#101820;color:#fff}.blog-section.background-dark a{color:#b8adff}
.layout-image-text .blog-columns{align-items:center}.layout-image-text.image-left>.blog-columns>.blog-column:first-child{order:1}.layout-image-text.image-left>.blog-columns>.blog-column:last-child{order:0}
.blog-columns{display:grid;grid-template-columns:repeat(var(--blog-columns,1),minmax(0,1fr));gap:24px}
.blog-column{min-width:0}.layout-cards .blog-column{border:1px solid #dde1e8;border-radius:12px;padding:20px;background:white}
.layout-cta{text-align:center}.blog-button-row{display:flex;margin:1rem 0}.align-left{justify-content:flex-start}.align-center{justify-content:center}.align-right{justify-content:flex-end}
.blog-callout{display:grid;grid-template-columns:minmax(110px,.3fr) minmax(0,1fr);align-items:stretch;gap:22px;border-left:10px solid #1800ff;border-radius:8px;padding:12px 16px;margin:10px 0;background:#edf1ff}
.blog-callout.tone-success{border-color:#14754a;background:#eaf8ef}.blog-callout.tone-warning{border-color:#916100;background:#fff7dd}
.blog-faq{border-bottom:1px solid #dce0e7;padding:16px 0}.blog-faq summary{cursor:pointer;font-weight:600}.blog-faq>div{padding-top:12px}
@media(max-width:640px){.blog-columns{grid-template-columns:1fr}.blog-section.spacing-spacious{padding:24px}.blog-section.spacing-comfortable{padding:16px}.layout-image-text.mobile-image-first>.blog-columns>.blog-column:first-child{order:1}.layout-image-text.mobile-image-first>.blog-columns>.blog-column:last-child{order:0}.layout-image-text.mobile-text-first>.blog-columns>.blog-column:first-child{order:0}.layout-image-text.mobile-text-first>.blog-columns>.blog-column:last-child{order:1}}
@container(max-width:640px){.blog-columns{grid-template-columns:1fr}.layout-image-text.mobile-image-first>.blog-columns>.blog-column:first-child{order:1}.layout-image-text.mobile-image-first>.blog-columns>.blog-column:last-child{order:0}.layout-image-text.mobile-text-first>.blog-columns>.blog-column:first-child{order:0}.layout-image-text.mobile-text-first>.blog-columns>.blog-column:last-child{order:1}}

.blog-custom-html{overflow-x:auto}.blog-custom-html table{border-collapse:collapse;width:100%;margin:16px 0}.blog-custom-html th,.blog-custom-html td{border:1px solid #d9dce7;padding:10px 14px;text-align:left;vertical-align:top}.blog-custom-html th{background:#efedff;font-weight:650}.blog-custom-html pre{white-space:pre-wrap}.blog-custom-html caption{padding:8px;text-align:left;font-weight:600}
.blog-missing-image{padding:24px;border:1px dashed #a76b00;border-radius:8px;background:#fff7dd;color:#6b4700}.blog-tags{display:flex;flex-wrap:wrap;gap:8px;padding:0!important;list-style:none!important}.blog-tags li{background:#f0f0f3;padding:6px 12px;border-radius:999px;font-size:12px}.blog-callout strong{font-weight:700}
.layout-callouts .blog-column,.layout-solution .blog-column{min-width:0}.layout-cards-two .blog-columns,.layout-showcase .blog-columns{grid-template-columns:repeat(2,minmax(0,1fr))}.layout-cards-two .blog-column{border:1px solid #dde1e8;border-radius:12px;padding:20px;background:white}.layout-cards h2,.layout-cards-two h2{font-size:1.15rem;margin-top:16px}
.layout-facts .blog-column{padding:12px;border-right:1px solid #dde1e8}.layout-facts h2{font-size:.8rem;font-weight:500;text-transform:uppercase;color:#545b70;margin:0}.layout-facts p{font-size:.9rem;font-weight:600;margin:.5rem 0}.layout-process .blog-columns{counter-reset:process-step;border:1px solid #dde1e8;border-radius:12px;padding:20px}.layout-process .blog-column{counter-increment:process-step}.layout-process .blog-column:before{content:counter(process-step,decimal-leading-zero);display:block;color:#3524e8;font-size:1.2rem;font-weight:650}.layout-process h2{font-size:1rem;margin:12px 0}.layout-process p{font-size:.85rem}
.layout-showcase .blog-column:first-child,.layout-showcase .blog-column:last-child{grid-column:span 2}.layout-showcase figure{margin:0}.layout-banner.background-dark h2,.layout-banner-cta.background-dark h2{color:#60e7c8}.layout-outcomes .blog-callout{position:relative;background:transparent;border:0;padding-left:32px}.layout-outcomes .blog-callout:before{content:'✓';position:absolute;left:0;color:#3524e8;font-size:22px}.blog-toc{border-left:2px solid #3524e8;padding:12px 20px}.blog-toc h2,.blog-toc h3{font-size:1rem;margin:0 0 10px}.blog-toc ul{list-style:none;padding:0}.blog-toc li{margin:8px 0;font-size:.9rem}
@media(max-width:640px){.layout-cards-two .blog-columns,.layout-showcase .blog-columns{grid-template-columns:1fr}.layout-showcase .blog-column:first-child,.layout-showcase .blog-column:last-child{grid-column:span 1}}
@container(max-width:640px){.layout-cards-two .blog-columns,.layout-showcase .blog-columns{grid-template-columns:1fr}.layout-showcase .blog-column:first-child,.layout-showcase .blog-column:last-child{grid-column:span 1}}
@media(min-width:1024px){.blog-section[data-desktop-visible="false"]{display:none!important}.blog-section[data-desktop-stacking="front"]{position:relative;z-index:2}.blog-section[data-desktop-stacking="back"]{position:relative;z-index:0}}
@media(min-width:641px) and (max-width:1023px){.blog-section[data-tablet-visible="false"]{display:none!important}.blog-section[data-tablet-stacking="front"]{position:relative;z-index:2}.blog-section[data-tablet-stacking="back"]{position:relative;z-index:0}}
@media(max-width:640px){.blog-section[data-mobile-visible="false"]{display:none!important}.blog-section[data-mobile-stacking="front"]{position:relative;z-index:2}.blog-section[data-mobile-stacking="back"]{position:relative;z-index:0}.blog-callout{grid-template-columns:minmax(90px,.3fr) minmax(0,1fr);gap:14px}}
`;
