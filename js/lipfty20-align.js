/* v20.0.5: keep the left-hand qualification card level with the bottom
   of the actual board frame, even when a player's status wraps or the
   desktop window is resized. This is presentation only. */
(function () {
  "use strict";
  const stage = document.querySelector(".game-stage");
  const reserve = stage?.querySelector(".reserve-panel");
  const qualification = stage?.querySelector(".qualification-panel");
  const board = stage?.querySelector(".board-frame");
  if (!stage || !reserve || !qualification || !board) return;

  const desktop = window.matchMedia("(min-width: 901px)");
  const phone = window.matchMedia("(max-width: 560px)");
  const actions = document.querySelector(".action-bar");
  const shell = document.querySelector(".app-shell");
  function fitPhoneBoard() {
    if (!actions || !shell) return;
    if (!phone.matches || document.documentElement.classList.contains("replay-mode")) {
      board.style.removeProperty("--phone-board-size");
      return;
    }
    // Measure the actual controls, including wrapped text, clocks and the
    // opening decision. The board is square and absorbs only the excess.
    // No overflow clipping: exceptionally short viewports may still scroll.
    const viewport=window.visualViewport;
    const height=viewport?.scale===1 ? viewport.height : window.innerHeight;
    const rect=board.getBoundingClientRect();
    const bottom=actions.getBoundingClientRect().bottom+window.scrollY;
    const padding=parseFloat(window.getComputedStyle(shell).paddingBottom)||0;
    const available=Math.floor(height-bottom+rect.height-padding-2);
    const size=Math.max(240,available)+"px";
    if(board.style.getPropertyValue("--phone-board-size")!==size)
      board.style.setProperty("--phone-board-size",size);
  }
  let queued = false;
  function alignCards() {
    queued = false;
    // Reset before measuring so changes in card content cannot accumulate.
    qualification.style.marginTop = "";
    fitPhoneBoard();
    if (!desktop.matches) return;
    // Never let decorative alignment push either held-piece row below
    // the visible game stage. A short window can scroll, but alignment
    // should not introduce any additional overflow.
    const boardBottom=board.getBoundingClientRect().bottom;
    const stageRect=stage.getBoundingClientRect?.();
    const stageBottom=stageRect ? stageRect.bottom-(stage.scrollTop||0)-2 : Infinity;
    const spare = Math.min(boardBottom,stageBottom) -
      qualification.getBoundingClientRect().bottom;
    if (spare > 1) qualification.style.marginTop = `${Math.round(spare)}px`;
  }
  function scheduleAlign() {
    if (queued) return;
    queued = true;
    window.requestAnimationFrame(alignCards);
  }
  window.addEventListener("resize", scheduleAlign);
  window.visualViewport?.addEventListener("resize", scheduleAlign);
  window.addEventListener("load", scheduleAlign, { once:true });
  if (typeof ResizeObserver === "function") {
    const observer = new ResizeObserver(scheduleAlign);
    observer.observe(board);
    observer.observe(stage);
    observer.observe(reserve);
    observer.observe(qualification);
    for (const selector of [".app-header",".turn-message-card",".player-status-card",".chess-clock-panel",".action-bar","#swap-box"]) {
      const item=document.querySelector(selector);
      if(item)observer.observe(item);
    }
  }
  // Opening Accept/Take may temporarily occupy the right-hand grid row.
  const swap = stage.querySelector("#swap-box");
  if (swap && typeof MutationObserver === "function") {
    const mutation = new MutationObserver(scheduleAlign);
    mutation.observe(swap, {attributes:true, attributeFilter:["hidden"]});
    if(document.documentElement)mutation.observe(document.documentElement,{attributes:true,attributeFilter:["class"]});
  }
  scheduleAlign();
})();
