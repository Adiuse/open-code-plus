// Scoped host-theme styles. No remote fonts, images, embeds or global CSS.
export const css=`
.ocs-native {
  --sc-bg:var(--background-base,#202124); --sc-card:var(--surface-base,#282a2d);
  --sc-raised:var(--surface-raised-base,#323438); --sc-border:var(--border-weak-base,#8885);
  --sc-text:var(--text-base,inherit); --sc-muted:var(--text-weak,#a8a9ae);
  --sc-accent:var(--surface-interactive-base,#456eae); --sc-on-accent:var(--text-on-interactive-base,#fff);
  --sc-good:var(--text-success-base,#80bd9d); --sc-warn:var(--text-warning-base,#dfb879);
  --sc-danger:var(--text-critical-base,#ec9898);
  font:inherit; font-size:13px; line-height:1.45; color:var(--sc-text);
  /* Inline-size containment has zero intrinsic width. Explicitly fill the
     host's flex/centred wrapper, rather than relying on intrinsic sizing. */
  display:block; width:100%; min-width:0; max-width:1100px; flex:1 1 auto; align-self:stretch;
  height:100%; min-height:0; margin:0 auto; overflow:auto;
  scrollbar-width:thin; box-sizing:border-box; container-type:inline-size;
}
.ocs-native *, .ocs-native *::before,.ocs-native *::after{box-sizing:border-box;min-width:0}
.ocs-native h2,.ocs-native h3,.ocs-native h4,.ocs-native p{margin:0;overflow-wrap:anywhere}
.ocs-native h2{font-size:17px;font-weight:650;letter-spacing:-.25px}
.ocs-native h3{font-size:14px;font-weight:650}
.ocs-native h4{font-size:12px;font-weight:650}
.ocs-native .sc-header{position:sticky;top:0;z-index:5;background:var(--sc-bg);padding:15px 16px 0;border-bottom:1px solid var(--sc-border)}
.ocs-native .sc-body{padding:16px;display:grid;gap:14px}
.ocs-native .sc-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.ocs-native .sc-between{justify-content:space-between}
.ocs-native .sc-grow{flex:1}
.ocs-native .sc-stack{display:grid;gap:10px}
.ocs-native .sc-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
.ocs-native .sc-wide{grid-column:1/-1}
.ocs-native .sc-muted{color:var(--sc-muted);font-size:12px}
.ocs-native .sc-small{font-size:11px}
.ocs-native .sc-mono{font:11px ui-monospace,SFMono-Regular,monospace;overflow-wrap:anywhere}
.ocs-native .sc-card{background:var(--sc-card);border:1px solid var(--sc-border);border-radius:8px;padding:13px;display:grid;gap:10px}
.ocs-native .sc-card.sc-editor{border-color:var(--border-base,#8888);padding:14px}
.ocs-native .sc-section{display:grid;gap:10px}
.ocs-native .sc-section-title{display:flex;align-items:center;justify-content:space-between;gap:8px}
.ocs-native .sc-divider{border-top:1px solid var(--sc-border);padding-top:12px}
.ocs-native .sc-account{margin:12px 0 8px;display:grid;gap:5px}
.ocs-native .sc-tabs{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px;margin-top:8px}
.ocs-native .sc-tabs button{border:0;border-bottom:2px solid transparent;border-radius:4px 4px 0 0;background:none;color:var(--sc-muted);padding:9px 5px}
.ocs-native .sc-tabs button[aria-pressed=true]{border-bottom-color:var(--sc-accent);color:var(--sc-text);font-weight:650;background:var(--sc-raised)}
.ocs-native .sc-metrics{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;border:1px solid var(--sc-border);border-radius:8px;background:var(--sc-card);overflow:hidden}
.ocs-native .sc-metric{display:grid;gap:3px;padding:11px 9px;border-inline-end:1px solid var(--sc-border)}
.ocs-native .sc-metric:last-child{border:0}
.ocs-native .sc-metric strong{font-size:22px;font-variant-numeric:tabular-nums;line-height:1.15;font-weight:620}
.ocs-native .sc-chip{display:inline-flex;align-items:center;gap:5px;padding:3px 7px;border-radius:5px;background:var(--sc-raised);font-size:11px;font-weight:550;overflow-wrap:anywhere;max-width:100%}
.ocs-native .sc-dot{display:inline-block;width:7px;height:7px;flex:0 0 7px;border-radius:50%;background:currentColor}
.ocs-native .sc-good{color:var(--sc-good)}
.ocs-native .sc-warn{color:var(--sc-warn)}
.ocs-native .sc-bad{color:var(--sc-danger)}
.ocs-native .sc-neutral{color:var(--sc-muted)}
.ocs-native label{display:grid;gap:5px;color:var(--sc-muted);font-size:12px;font-weight:500;min-width:0}
.ocs-native input,.ocs-native textarea,.ocs-native select,.ocs-native button{font:inherit;color:var(--sc-text);border:1px solid var(--sc-border);border-radius:6px;background:var(--sc-bg);min-width:0}
.ocs-native input,.ocs-native textarea,.ocs-native select{width:100%;padding:8px;color-scheme:light dark;min-height:34px}
.ocs-native select{padding-inline-end:16px;text-overflow:ellipsis}
.ocs-native select option{background:var(--sc-bg);color:var(--sc-text)}
.ocs-native textarea{min-height:100px;resize:vertical;line-height:1.5}
.ocs-native button{padding:6px 10px;cursor:pointer;min-height:32px;text-align:center;line-height:1.35;font-weight:550}
.ocs-native button:hover:not(:disabled){background:var(--sc-raised)}
.ocs-native button:disabled,.ocs-native input:disabled,.ocs-native select:disabled{opacity:.52;cursor:not-allowed}
.ocs-native button:focus-visible,.ocs-native input:focus-visible,.ocs-native textarea:focus-visible,.ocs-native select:focus-visible,.ocs-native summary:focus-visible{outline:2px solid var(--sc-accent);outline-offset:2px}
.ocs-native button.sc-primary{background:var(--sc-accent);color:var(--sc-on-accent);border-color:transparent}
.ocs-native button.sc-primary:hover:not(:disabled){filter:brightness(1.13)}
.ocs-native button.sc-danger{color:var(--sc-danger)}
.ocs-native button.sc-quiet{background:transparent}
.ocs-native button.sc-link{border:0;background:transparent;padding:4px;color:var(--sc-muted);text-align:start}
.ocs-native .sc-add{width:100%;padding:9px;border-style:dashed;background:transparent}
.ocs-native .sc-notice{margin:10px 0;padding:10px 12px;border:1px solid var(--sc-border);border-inline-start:3px solid var(--sc-warn);border-radius:6px;background:var(--sc-card);overflow-wrap:anywhere}
.ocs-native .sc-notice.sc-success{border-inline-start-color:var(--sc-good)}
.ocs-native .sc-confirm{margin:10px 0;display:grid;gap:8px;border:1px solid var(--sc-warn);border-radius:7px;background:var(--sc-card);padding:10px}
.ocs-native .sc-empty{border:1px dashed var(--sc-border);padding:20px 14px;border-radius:8px;text-align:center;display:grid;gap:8px}
.ocs-native .sc-preview{white-space:pre-wrap;overflow-wrap:anywhere;max-height:70px;overflow:hidden;padding:9px;border-radius:5px;background:var(--sc-bg);color:var(--sc-text)}
.ocs-native .sc-card:has(details[open]) .sc-preview{display:none}
.ocs-native .sc-preview-full{white-space:pre-wrap;overflow-wrap:anywhere;max-height:300px;overflow:auto;background:var(--sc-bg);padding:9px}
.ocs-native .sc-details{border-top:1px solid var(--sc-border);padding-top:8px}
.ocs-native summary{cursor:pointer;color:var(--sc-muted);font-size:12px;padding:3px 0}
.ocs-native details[open] summary{margin-bottom:8px;color:var(--sc-text)}
.ocs-native fieldset{margin:0;padding:0;border:0;display:grid;gap:14px;min-width:0}
.ocs-native .sc-progress{font-size:11px;color:var(--sc-muted)}
.ocs-native pre{font:11px ui-monospace,monospace;white-space:pre-wrap;overflow-wrap:anywhere;margin:0}
@media(prefers-color-scheme:light){.ocs-native{--sc-bg:var(--background-base,#f9fafb);--sc-card:var(--surface-base,#fff);--sc-raised:var(--surface-raised-base,#eef0f3);--sc-border:var(--border-weak-base,#cbd0d7);--sc-muted:var(--text-weak,#565d69);--sc-good:var(--text-success-base,#247147);--sc-warn:var(--text-warning-base,#8b5a15);--sc-danger:var(--text-critical-base,#aa3c3c)}}
@container(max-width:370px){.ocs-native .sc-header{padding:12px 10px 0}.ocs-native .sc-body{padding:10px}.ocs-native .sc-grid{grid-template-columns:1fr}.ocs-native .sc-card{padding:10px}.ocs-native .sc-metric{padding:9px 6px}.ocs-native .sc-metric strong{font-size:19px}}
`;
