(function () {
  "use strict";

  // This is the version of the JavaScript actually running in this tab.
  // Build-info can update while an old tab stays open, so never use that
  // separate file as evidence that the currently executing code is new.
  const APP_CODE_VERSION = "21.0.10";
  function isNewerPublishedVersion(published) {
    if (typeof published !== "string" || !/^\d+\.\d+\.\d+$/.test(published)) return false;
    const currentParts = APP_CODE_VERSION.split(".").map(Number);
    const publishedParts = published.split(".").map(Number);
    for (let i=0; i<3; i++) {
      if (publishedParts[i] !== currentParts[i]) return publishedParts[i] > currentParts[i];
    }
    return false;
  }
  const R = window.LipftyRules;
  const CORNERS = [0, 7, 56, 63];
  // Player 1 faces the board from the bottom; Player 2 from the top.
  // Right-hand Move and left-hand Jump corners are relative to each player.
  const KEY_CORNERS = [{move:63,jump:56},{move:0,jump:7}];
  function keyCorner(player,kind) { return KEY_CORNERS[player]?.[kind] ?? null; }
  const ANCHORS = [...R.ANCHOR_SQUARES];
  const EDGE_DEFS = [
    { name: "top", cells: [1,2,3,4,5,6], corners: [0,1] },
    { name: "right", cells: [15,23,31,39,47,55], corners: [1,3] },
    { name: "bottom", cells: [57,58,59,60,61,62], corners: [2,3] },
    { name: "left", cells: [8,16,24,32,40,48], corners: [0,2] }
  ];
  const COLOURS = {
    black: ["Black", "#1d1d1d"], white: ["White", "#f8f8f4"],
    red: ["Red", "#d6423a"], blue: ["Blue", "#2d65ad"], green: ["Green", "#318653"],
    yellow: ["Yellow", "#e2ad34"], purple: ["Purple", "#7955a6"], orange: ["Orange", "#d97832"]
  };

  const el = id => document.getElementById(id);
  const boardEl = el("board");
  const statusEl = el("status");
  const currentEl = el("current-player");
  const reserveInfoEl = el("reserve-info");
  const blackBtn = el("choose-black");
  const whiteBtn = el("choose-white");
  const undoBtn = el("undo");
  const redoBtn = el("redo");
  const swapBox = el("swap-box");
  const jumpChoiceBox = el("jump-choice-box");
  const openingDecisionDialog = el("opening-decision-dialog");
  let openingDecisionPending = false;

  function clearOpeningDecisionNotice() {
    openingDecisionPending = false;
    if (openingDecisionDialog.open) openingDecisionDialog.close();
  }

  function dismissOpeningDecision() {
    if (!openingDecisionPending) return;
    clearOpeningDecisionNotice();
    processFlow();
  }

  function showComputerOpeningDecision(takePosition) {
    el("opening-decision-title").textContent = takePosition
      ? "Computer chose Take position"
      : "Computer chose Accept";
    el("opening-decision-description").textContent = takePosition
      ? "The first piece stays where you placed it. You play again, after the computer chooses the colour for your next move."
      : "The first piece stays where you placed it. You now choose a reserve colour for the computer's next move.";
    openingDecisionPending = true;
    // Do not run the computer or charge either player for reading this message.
    stopClock();
    openingDecisionDialog.showModal();
  }

  let nextPieceId = 1;
  let state;
  let history = [];
  let redoHistory = [];
  let timer = null;
  let clockInterval = null;
  let clockRemainingMs = [0, 0];
  let clockActivePlayer = null;
  let clockLastTick = null;
  let resultRecorded = false;
  let recordedResult = null;

  function defaultSettings() {
    return {
      mode: "computer", level: "standard", version: "spaced", starter: "random",
      player1: "Player", player2: "Player 2", colour1: "red", colour2: "blue",
      clockMinutes: 0, clockIncrement: 0, computerDelay: 2, sound: true, animations: true, language: "en-GB",
      finalFour: false, undo: true, colourDefaultsVersion: 1403
    };
  }
  function loadSettings() {
    try {
      const saved = JSON.parse(localStorage.getItem("lipfty14-settings") || "{}");
      if (saved.colourDefaultsVersion !== 1403) {
        if ((saved.colour1 === undefined || saved.colour1 === "black") &&
            (saved.colour2 === undefined || saved.colour2 === "white")) {
          saved.colour1 = "red"; saved.colour2 = "blue";
        }
        saved.colourDefaultsVersion = 1403;
      }
      delete saved.matchLength; // retire historical match settings
      // Persist a valid delay; older installs receive the new 2-second default.
      saved.computerDelay = [0,1,2,3].includes(Number(saved.computerDelay)) &&
        saved.computerDelay !== null && saved.computerDelay !== "" ? Number(saved.computerDelay) : 2;
      // v20.0.9: two spaced-shape rule sets only. Previously saved Easy/Standard
      // modes become the new Standard (Spaced Squares Only), without restoring lines.
      saved.version = saved.version === "advanced" ? "advanced" : "spaced";
      saved.finalFour = saved.finalFour === true;
      return { ...defaultSettings(), ...saved };
    } catch (_) { return defaultSettings(); }
  }
  function saveSettings() {
    try { localStorage.setItem("lipfty14-settings", JSON.stringify(settings)); } catch (_) {}
  }
  let settings = loadSettings();

  function colourCss(c) { return COLOURS[c === "black" ? settings.colour1 : settings.colour2][1]; }
  function colourName(c) { return COLOURS[c === "black" ? settings.colour1 : settings.colour2][0]; }

  function applyColours() {
    document.documentElement.style.setProperty("--piece-black", colourCss("black"));
    document.documentElement.style.setProperty("--piece-white", colourCss("white"));
    document.documentElement.classList.toggle("animations-off", settings.animations === false);
  }
  function isComputer(p) { return settings.mode === "computer" && p === 1; }
  function playerName(p) {
    if (isComputer(p)) return "Computer";
    if (settings.mode === "computer") return settings.player1 || "Player";
    return p === 0 ? (settings.player1 || "Player 1") : (settings.player2 || "Player 2");
  }
  function other(p) { return p === 0 ? 1 : 0; }

  function shuffled(a) {
    a = [...a];
    for (let i = a.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function freshReserve() {
    const active = Array(64).fill(null), locked = Array(64).fill(null);
    const normal = EDGE_DEFS.flatMap(e => e.cells);
    shuffled([...Array(12).fill("black"), ...Array(12).fill("white")]).forEach((c,i) => active[normal[i]] = c);
    shuffled(["black","black","white","white"]).forEach((c,slot)=>locked[CORNERS[slot]]=c);
    return { active, locked };
  }

  function chooseStarter() {
    if (settings.starter === "player") return 0;
    if (settings.starter === "computer") return 1;
    if (settings.starter === "alternate") {
      const previous = localStorage.getItem("lipfty14-last-starter") || "computer";
      const next = previous === "player" ? "computer" : "player";
      localStorage.setItem("lipfty14-last-starter", next);
      return next === "player" ? 0 : 1;
    }
    return Math.random() < 0.5 ? 0 : 1;
  }

  function freshState(starter = chooseStarter()) {
    const reserve = freshReserve();
    // v18.0.12 experimental opening: every inner square starts empty.
    // The four Keys are held separately and never enter the playing area.
    const board=Array(36).fill(null);
    // Each player holds one Key of each colour. Corners start empty.
    const red=CORNERS.filter(i=>reserve.locked[i]==="black");
    const blue=CORNERS.filter(i=>reserve.locked[i]==="white");
    if(red.length!==2||blue.length!==2)throw Error("Invalid four-special setup");
    const heldRequirements=[0,1].map(()=>spacedMode() ? ({
      // Before the first non-placement action, the colours have no assigned task.
      // Both players have one Key of each colour; the first action fixes
      // which special qualifies for Move and which for Jump for both players.
      move:{colour:"black",source:red.pop()},
      jump:{colour:"white",source:blue.pop()}
    }) : ({
      move:{colour:"white",source:blue.pop()},
      jump:{colour:"black",source:red.pop()}
    }));
    CORNERS.forEach(i=>reserve.locked[i]=null);
    return {
      phase: "main",
      board,
      finalFourPhase:false,
      reserve,
      openingReserve: Array(64).fill(null),
      selectedOpeningIndex: null,
      releasedCorners: [false,false,false,false],
      clearedEdges: [false,false,false,false],
      openingRemaining: { black: 0, white: 0 },
      openingPlaced: 0,
      // Opening chooser selects an ordinary colour for the first placer.
      currentPlayer: other(starter),
      colourChooser: starter,
      openingChooser: starter,
      firstPlacer: other(starter),
      heldCorners: [null,null], // obsolete v18 compatibility slot
      heldRequirements,
      completedRequirements: [{move:false,jump:false},{move:false,jump:false}],
      // All completed board actions per player, including compulsory placements.
      // Automatic returns of qualification specials and colour choices do not count.
      turnCounts: [0, 0],
      sharedQualificationColours: null,
      pendingReturnKind:null,
      pendingReturnExtra:null,
      qualificationCornerColours: [null,null],
      qualified: [false,false],
      pendingReturnPlayer: null,
      choosingColour: true,
      assignedColour: null,
      selectedReserveIndex: null,
      selectedBoardIndex: null,
      boardSelectionNotice: "",
      legalMoves: new Set(),
      legalJumps: new Map(),
      protectedPieceId: null,
      consequence: null,
      redeployPiece: null,
      pendingSwap: null,
      swapDone: false,
      winner: null,
      winningCells: [],
      winType: null,
      lastReleaseMessage: "",
      positionDecisionMessage: ""
    };
  }

  function cloneState(s) {
    return {
      ...s,
      board: s.board.map(p => p ? {...p} : null),
      reserve: { active: [...s.reserve.active], locked: [...s.reserve.locked] },
      openingReserve: [...s.openingReserve],
      releasedCorners: [...s.releasedCorners], clearedEdges: [...s.clearedEdges],
      openingRemaining: {...s.openingRemaining},
      heldCorners: s.heldCorners.map(c => c ? {...c} : null),
      heldRequirements: s.heldRequirements.map(x=>({
        move:x.move?{...x.move}:null,jump:x.jump?{...x.jump}:null
      })),
      completedRequirements: s.completedRequirements.map(x=>({...x})),
      turnCounts: [...s.turnCounts],
      sharedQualificationColours: s.sharedQualificationColours ? {...s.sharedQualificationColours} : null,
      qualificationCornerColours: [...s.qualificationCornerColours],
      qualified: [...s.qualified],
      pendingReturnExtra: s.pendingReturnExtra ? {...s.pendingReturnExtra} : null,
      legalMoves: new Set(s.legalMoves), legalJumps: new Map(s.legalJumps),
      consequence: s.consequence ? {...s.consequence,
        firstHeld:s.consequence.firstHeld ? {...s.consequence.firstHeld,
          piece:s.consequence.firstHeld.piece ? {...s.consequence.firstHeld.piece} : undefined} : undefined,
        secondHeld:s.consequence.secondHeld ? {...s.consequence.secondHeld} : undefined} : null,
      redeployPiece: s.redeployPiece ? {...s.redeployPiece} : null,
      pendingSwap: s.pendingSwap ? {...s.pendingSwap} : null,
      winningCells: [...s.winningCells]
    };
  }
  // Count every successfully completed board action (Place, Move or Jump),
  // including compulsory follow-up placements in the two-held exchanges.
  function countPlayedTurn() {
    state.turnCounts[state.currentPlayer] += 1;
  }
  function checkpoint() {
    if (state.winner !== null) return;
    if (settings.undo) settleClock();
    redoHistory = []; // A new decision replaces the undone future.
    const snap=recordSnapshot();
    gameCheckpoints.push(snap);
    if (settings.undo) {
      history.push(snap);
      if (history.length > 60) history.shift();
    }
  }
  function undoActor(s) {
    return s.pendingSwap ? s.pendingSwap.decider : s.choosingColour ? s.colourChooser : s.currentPlayer;
  }
  function canUndo() {
    return settings.undo && history.some(snap => !isComputer(undoActor(snap.state)));
  }
  function undo() {
    if(replayClock)return;
    if (!canUndo()) return;
    clearOpeningDecisionNotice();
    clearTimeout(timer);
    settleClock();
    const future={snapshot:recordSnapshot(),nextId:nextPieceId,history:[],checkpoints:[]};
    rollbackResult();
    let snap;
    // Undo and Redo use the same decision boundary, including computer replies.
    do { snap = history.pop(); future.history.unshift(snap); } while (isComputer(undoActor(snap.state)));
    const branch=gameCheckpoints.indexOf(snap);
    if(branch>=0)future.checkpoints=gameCheckpoints.splice(branch);
    redoHistory.push(future);
    state = cloneState(snap.state);
    // Selection is a transient input gesture, not part of the board position.
    clearSelection();
    restoreClock(snap.clock);
    render(); processFlow();
  }
  function canRedo() { return settings.undo && redoHistory.length>0; }
  function redo() {
    if(replayClock||!canRedo())return;
    clearOpeningDecisionNotice();
    clearTimeout(timer);
    const future=redoHistory.pop();
    rollbackResult();
    history.push(...future.history);
    if(history.length>60)history.splice(0,history.length-60);
    gameCheckpoints.push(...future.checkpoints);
    state=cloneState(future.snapshot.state);
    nextPieceId=future.nextId;
    clearSelection();
    restoreClock(future.snapshot.clock);
    if(state.winner!==null)maybeRecordResult();
    render();processFlow();
  }

  function ordinaryReserveIndices(exclude = null) {
    return state.reserve.active.map((colour,i) => colour && i !== exclude && !CORNERS.includes(i) ? i : null).filter(i => i !== null);
  }
  function activeReserveIndices(colour = null, exclude = null) {
    return (state.finalFourPhase ? finalFourCorners(state, state.currentPlayer).filter(i=>i!==exclude) : ordinaryReserveIndices(exclude)).filter(i => !colour || reserveColourAt(i) === colour);
  }

  function reserveColourAt(i) { return state.finalFourPhase ? state.reserve.locked[i] : state.reserve.active[i]; }
  function finalFourCorners(s,p) { return [keyCorner(p,"move"),keyCorner(p,"jump")].filter(i=>s.reserve.locked[i]); }
  function finalFourTurn(s) { return 5-CORNERS.filter(i=>s.reserve.locked[i]).length; }
  function eligibleFinalFour(s) {
    return !s.finalFourPhase && s.phase==="main" && !s.redeployPiece &&
      s.qualified.every(Boolean) && s.completedRequirements.every(x=>x.move&&x.jump) &&
      s.heldRequirements.every(x=>!x.move&&!x.jump) &&
      !s.reserve.active.some((c,i)=>c&&!CORNERS.includes(i)) &&
      CORNERS.every(i=>s.reserve.locked[i]) && s.board.filter(Boolean).length===24;
  }
  const COMPACT_DIAMONDS=[];
  for(let r=1;r<5;r++)for(let c=1;c<5;c++)COMPACT_DIAMONDS.push([(r-1)*6+c,r*6+c+1,(r+1)*6+c,r*6+c-1]);
  function finalFourPatterns(version,turn) {
    return [...SPACED_SQUARES.map(cells=>({cells,type:"square"})),
      ...(version==="advanced"?SPACED_DIAMONDS.map(cells=>({cells,type:"diamond"})):[]),
      ...(turn>=3?R.TIGHT_SQUARES.map(cells=>({cells,type:"tight-square"})):[]),
      ...(turn>=3&&version==="advanced"?COMPACT_DIAMONDS.map(cells=>({cells,type:"compact-diamond"})):[])];
  }
  function finalFourPatternAt(board,to,turn,version) {
    const colour=board[to]?.colour;
    return colour&&finalFourPatterns(version,turn).find(p=>p.cells.includes(to)&&p.cells.every(i=>board[i]?.colour===colour));
  }
  function enterFinalFour(s,current) {
    Object.assign(s,{finalFourPhase:true,winner:null,winType:null,winningCells:[],currentPlayer:current,
      colourChooser:other(current),choosingColour:true,assignedColour:null,selectedReserveIndex:null,
      selectedBoardIndex:null,legalMoves:new Set(),legalJumps:new Map(),consequence:null,redeployPiece:null,
      protectedPieceId:null,positionDecisionMessage:"",boardSelectionNotice:""});
  }
  function placeFinalFour(index) {
    const source=state.selectedReserveIndex,actor=state.currentPlayer,colour=state.assignedColour;
    if(!Number.isInteger(index)||index<0||index>=36||state.board[index]||
      !finalFourCorners(state,actor).includes(source)||!colour||state.reserve.locked[source]!==colour)return;
    checkpoint();
    const turn=finalFourTurn(state);
    state.board[index]={id:nextPieceId++,colour,pinned:false,special:true,anchor:false};
    state.reserve.locked[source]=null;
    countPlayedTurn();playTone("place");clearSelection();
    state.assignedColour=null;state.selectedReserveIndex=null;
    const win=finalFourPatternAt(state.board,index,turn,settings.version);
    if(win){
      state.winner=actor;state.winType=win.type;state.winningCells=[...win.cells];state.choosingColour=false;
      stopClock();maybeRecordResult();playTone("win");render();maybeOfferUpdate();return;
    }
    if(turn===4){finishDraw();return;}
    state.currentPlayer=other(actor);state.colourChooser=actor;state.choosingColour=true;
    render();processFlow();
  }
  // Opponent chooses a colour to minimise the recipient's best outcome.
  // At most four plies; both ordinary and compact wins use the live rules.
  function finalFourDecision(s) {
    const board=[...s.board],keys=[0,1].map(p=>finalFourCorners(s,p).map(i=>s.reserve.locked[i]));
    const memo=new Map(),version=settings.version;
    const patterns=[null,...[1,2,3,4].map(t=>Array.from({length:36},(_,i)=>finalFourPatterns(version,t).filter(p=>p.cells.includes(i))))];
    function bestFor(actor,colour,turn) {
      let score=-Infinity,to=null;
      const k=keys[actor].indexOf(colour);keys[actor].splice(k,1);
      for(let i=0;i<36;i++)if(!board[i]){
        board[i]={colour};
        const win=patterns[turn][i].some(p=>p.cells.every(j=>board[j]?.colour===colour));
        const value=win?5-turn:turn===4?0:-search(other(actor),turn+1);
        board[i]=null;
        if(value>score){score=value;to=i;}
        if(score===5-turn)break;
      }
      keys[actor].splice(k,0,colour);
      return {score,to,colour};
    }
    function search(actor,turn) {
      const key=board.map(p=>p?.colour==="black"?"b":p?"w":".").join("")+"|"+keys.map(x=>x.join(",")).join("|")+"|"+actor;
      if(memo.has(key))return memo.get(key);
      let score=Infinity;
      for(const colour of [...keys[actor]]) {score=Math.min(score,bestFor(actor,colour,turn).score);if(score===-(4-turn))break;}
      memo.set(key,score);return score;
    }
    const actor=s.currentPlayer,turn=finalFourTurn(s);
    if(!s.choosingColour)return bestFor(actor,s.assignedColour,turn);
    return [...keys[actor]].map(c=>bestFor(actor,c,turn)).sort((a,b)=>a.score-b.score)[0];
  }

  function reserveCount(colour) { return activeReserveIndices(colour).length; }
  function reserveTotal() { return activeReserveIndices().length; }
  function reserveColourCount() { return ["black","white"].filter(c => reserveCount(c) > 0).length; }
  function placementOnlyNow() { return state.finalFourPhase; }

  function blockedAnchors() { return []; }

  // Both live versions use shared Key colours and neutral Moves.
  function spacedMode() { return settings.version === "spaced" || settings.version === "advanced"; }
  function advancedMode() { return settings.version === "advanced"; }
  // Genuinely spaced axis-aligned squares: four equal-colour vertices,
  // sides 2..5 board intervals. No 2x2, line or diamond wins.
  const SPACED_SQUARES = R.AXIS_SQUARES.filter(pattern =>
    Math.abs((pattern[1] % 6) - (pattern[0] % 6)) >= 2);
  // 45-degree squares (diamonds) with TWO grid intervals between
  // consecutive vertices, excluding compact 3x3 diamonds (radius 1).
  // On a 6x6 board the only spaced radius is 2: four possible diamonds.
  const SPACED_DIAMONDS = [];
  for (let radius = 2; radius < 3; radius++) {
    for (let row = radius; row < 6 - radius; row++) {
      for (let col = radius; col < 6 - radius; col++) {
        SPACED_DIAMONDS.push([
          (row - radius) * 6 + col, row * 6 + col + radius,
          (row + radius) * 6 + col, row * 6 + col - radius
        ]);
      }
    }
  }
  function ruleOptions() {
    return {
      allowDiagonal: true,
      allowSquare: settings.version === "medium",
      spacedSquareOnly: spacedMode(),
      spacedDiamondAlso: advancedMode(),
      inactiveWinCells: blockedAnchors()
    };
  }
  function gameWin(board, options = ruleOptions()) {
    if (!options.spacedSquareOnly) return R.checkWin(board, options);
    const blocked = new Set(options.inactiveWinCells || []);
    for (const [pattern, type] of [
      ...SPACED_SQUARES.map(p=>[p,"square"]),
      ...(options.spacedDiamondAlso ? SPACED_DIAMONDS.map(p=>[p,"diamond"]) : [])
    ]) {
      if (pattern.some(i=>blocked.has(i))) continue;
      const first=board[pattern[0]]?.colour;
      if (first && pattern.every(i=>board[i]?.colour===first))
        return {line:[...pattern],colour:first,type};
    }
    return null;
  }

  // Legacy recordings may contain earned but not yet returned Keys. New live
  // actions never queue returns. Settle a legacy branch on its cloned state
  // before resuming play, without editing the original recorded history.
  function settleEarnedCornerOnGameEnd(s=state) {
    const due = [];
    if(s.pendingReturnPlayer!=null)
      due.push({player:s.pendingReturnPlayer, kind:s.pendingReturnKind});
    if(s.pendingReturnExtra)due.push(s.pendingReturnExtra);
    for(const {player,kind} of due){
      const held=s.heldRequirements[player]?.[kind];
      if(!s.completedRequirements[player]?.[kind] || !held ||
          !putHeldCorner(player,keyCorner(player,kind),kind,s))
        throw Error("Designated Key Corner unavailable");
    }
    s.pendingReturnPlayer=null;
    s.pendingReturnKind=null;
    s.pendingReturnExtra=null;
  }

  function oppositeColour(colour){return colour==="black"?"white":"black";}
  function qualifiesForSpecial(player, kind, colour) {
    if (state.completedRequirements[player][kind]) return false;
    return !spacedMode() || !state.sharedQualificationColours ||
      state.sharedQualificationColours[kind]===colour;
  }
  function lockSharedQualification(kind, colour) {
    if (!spacedMode() || state.sharedQualificationColours) return;
    const mapping = kind==="move"
      ? {move:colour,jump:oppositeColour(colour)}
      : {move:oppositeColour(colour),jump:colour};
    state.sharedQualificationColours=mapping;
    // Assign the two physically held coloured specials to the fixed tasks.
    // No special has returned yet; this happens at the first non-placement.
    for (const held of state.heldRequirements) {
      const existing=[held.move,held.jump];
      held.move=existing.find(piece=>piece?.colour===mapping.move);
      held.jump=existing.find(piece=>piece?.colour===mapping.jump);
      if(!held.move||!held.jump)throw Error("Missing coloured qualification special");
    }
  }
  function creditQualifyingAction(player,kind,colour=state.assignedColour) {
    if (spacedMode()) lockSharedQualification(kind,colour);
    if (!qualifiesForSpecial(player,kind,colour)) return;
    // Return the earned Key as part of the legal board action, before
    // handing over a colour or starting any compulsory playing sequence.
    if(!putHeldCorner(player,keyCorner(player,kind),kind))
      throw Error("Designated Key Corner unavailable");
    const flags=state.completedRequirements[player];
    flags[kind]=true;
    state.qualified[player]=flags.move&&flags.jump;
  }

  // A winning action still requires both Keys to have returned BEFORE it.
  // Old replay snapshots may retain a pending return until resumed.
  function bothSpecialsReturned(player=state.currentPlayer) {
    const held=state.heldRequirements[player];
    return state.qualified[player] && !held.move && !held.jump &&
      state.pendingReturnPlayer !== player && state.pendingReturnExtra?.player !== player;
  }
  // Every new line/square must contain the action's previously EMPTY landing
  // square. Pre-index those shapes once instead of searching every pattern
  // for every candidate AI action (important on mobile hardware).
  const WINNING_PATTERNS_AT = (() => {
    const lines=Array.from({length:36},()=>[]);
    const standard=Array.from({length:36},()=>[]);
    const spaced=Array.from({length:36},()=>[]);
    const advanced=Array.from({length:36},()=>[]);
    for(const pattern of [...R.ORTHOGONAL_LINES,...R.DIAGONAL_LINES])
      for(const i of pattern){lines[i].push(pattern);standard[i].push(pattern);}
    for(const pattern of R.TIGHT_SQUARES)
      for(const i of pattern)standard[i].push(pattern);
    for(const pattern of SPACED_SQUARES)
      for(const i of pattern){spaced[i].push(pattern);advanced[i].push(pattern);}
    for(const pattern of SPACED_DIAMONDS)
      for(const i of pattern)advanced[i].push(pattern);
    return {lines,standard,spaced,advanced};
  })();
  function patternsAt(index) {
    return advancedMode() ? WINNING_PATTERNS_AT.advanced[index]
      : spacedMode() ? WINNING_PATTERNS_AT.spaced[index]
      : settings.version === "medium" ? WINNING_PATTERNS_AT.standard[index]
      : WINNING_PATTERNS_AT.lines[index];
  }
  function createsNewPattern(action) {
    const {to,from,over,type}=action;
    if(!Number.isInteger(to)||to<0||to>=36||state.board[to])return false;
    const colour=type==='place'
      ? (action.colour||state.redeployPiece?.colour||state.assignedColour)
      : state.board[from]?.colour;
    if(!colour)return false;
    const patterns=patternsAt(to);
    // For a Jump, the jumped piece is removed before testing the completed
    // board. Removing a piece cannot create a line, but may break one.
    return patterns.some(pattern=>pattern.every(i=>i===to || (
      i!==from && !(type==='jump'&&i===over) && state.board[i]?.colour===colour
    )));
  }
  function forbiddenPatternAction(action,player=state.currentPlayer) {
    return !bothSpecialsReturned(player)&&createsNewPattern(action);
  }
  function legalEmptySquares(colour=state.redeployPiece?.colour||state.assignedColour) {
    return state.board.map((p,to)=>!p&&!forbiddenPatternAction({type:'place',to,colour})?to:null).filter(to=>to!==null);
  }
  function finishWin() {
    const w = gameWin(state.board, ruleOptions());
    // BOTH corners must have physically returned before an ordinary pattern can win.
    if (!w || !bothSpecialsReturned(state.currentPlayer)) return false;
    settleEarnedCornerOnGameEnd();
    state.winner = state.currentPlayer;
    state.winningCells = [...w.line];
    state.winType = w.type;
    state.choosingColour = false;
    state.selectedBoardIndex = null;
    stopClock(); maybeRecordResult(); playTone("win");
    render();
    maybeOfferUpdate();
    return true;
  }

  function putHeldCorner(player,index,kind=state.pendingReturnKind,s=state) {
    const held=s.heldRequirements[player]?.[kind];
    if(!held || index!==keyCorner(player,kind) || s.reserve.locked[index] || s.reserve.active[index]) return false;
    s.reserve.locked[index]=held.colour;
    s.heldRequirements[player][kind]=null;
    return true;
  }

  // Research candidate: failure to complete a mandatory legal action is a loss.
  // This special forfeit overrides normal qualification: the opponent wins
  // even if the opponent has not returned both corners.
  function finishIllegalActionForfeit() {
    if (state.winner!==null)return false;
    settleEarnedCornerOnGameEnd();
    state.winner=other(state.currentPlayer);
    state.winType='illegal-action-forfeit';
    state.choosingColour=false;
    state.consequence=null;
    state.redeployPiece=null;
    state.pendingReturnPlayer=null;
    state.pendingReturnKind=null;
    state.pendingReturnExtra=null;
    clearSelection();
    stopClock();maybeRecordResult();playTone('win');render();maybeOfferUpdate();
    return true;
  }
  function noLegalBoardAction() {
    if (!state||state.winner!==null||state.phase!=='main'||state.pendingSwap||state.choosingColour)return false;
    // Count actual legal destinations for fixed-colour compulsory placement.
    if (state.redeployPiece) {
      if(legalEmptySquares(state.redeployPiece.colour).length)return false;
      if(state.consequence?.type!=="two-held-choice")return true;
    } else {
      if (state.selectedReserveIndex===null) return false;
      if (legalEmptySquares(state.assignedColour).length)return false;
    }
    // In a two-held choice, a legal Move is an alternative to Place.
    if(canMoveOrJump())
      return !state.board.some((piece,i)=>piece &&
        (boardPieceOptions(i).moves.length||boardPieceOptions(i).jumps.length));
    return true;
  }
  function finishQualificationForfeit() {
    // Called at the exhaustion of BOTH ordinary reserve colours only.
    const missing=state.qualified.map((ok,p)=>ok?null:p).filter(p=>p!==null);
    if(!missing.length)return false;
    settleEarnedCornerOnGameEnd();
    if(missing.length===2){
      state.winType="double-qualification";
      finishDraw();
      return true;
    }
    state.winner=other(missing[0]);
    state.winType="qualification";
    state.choosingColour=false;
    state.pendingReturnPlayer=null;
    state.pendingReturnKind=null;
    state.pendingReturnExtra=null;
    state.consequence=null;
    state.redeployPiece=null;
    clearSelection();
    stopClock();maybeRecordResult();playTone("win");render();maybeOfferUpdate();
    return true;
  }

  function releaseCorner(slot) {
    if (state.releasedCorners[slot]) return false;
    state.releasedCorners[slot] = true;
    const outer = CORNERS[slot];
    const colour = state.reserve.locked[outer];
    if (colour) {
      state.reserve.active[outer] = colour;
      state.reserve.locked[outer] = null;
    }
    return true;
  }
  function updateEdgeReleases() {
    state.releasedCorners = CORNERS.map(i => !!state.reserve.active[i] && ordinaryReserveIndices().length === 0);
  }

  function consumeReserve(index) {
    if (CORNERS.includes(index)) return null; // Keys are never playable reserves.
    const colour = state.reserve.active[index];
    if (!colour) return null;
    const piece = { id: nextPieceId++, colour, pinned:false, special:false, anchor:false };
    state.reserve.active[index]=null;
    updateEdgeReleases();
    return piece;
  }

  function availableChoiceColours() {
    if (state.phase === "opening") return ["black","white"].filter(c => state.openingRemaining[c] > 0);
    const exclude = state.consequence?.type === "move-handover" ? state.consequence.heldIndex : null;
    return ["black","white"].filter(c => activeReserveIndices(c, exclude).length > 0);
  }

  function settleMoveHandoverChoice(){
    const c=state.consequence;
    if(c?.type!=="move-handover")return;
    state.consequence={type:"two-held-choice",origin:"move",
      first:c.responder,second:c.mover,
      firstHeld:{kind:"reserve",index:state.selectedReserveIndex,colour:state.assignedColour},
      secondHeld:{kind:"reserve",index:c.heldIndex,colour:c.heldColour},
      protectedPieceId:c.protectedPieceId};
  }

  function chooseColour(colour, exactIndex = null) {
    if(replayClock)return;
    if (!state.choosingColour || state.winner !== null) return;
    if (!availableChoiceColours().includes(colour)) return;
    if(state.finalFourPhase&&exactIndex!==null&&!activeReserveIndices(colour).includes(exactIndex))return;
    checkpoint();

    if (state.phase === "opening") {
      const sources = CORNERS.filter(index => state.openingReserve[index] === colour);
      if (!sources.length || (exactIndex !== null && !sources.includes(exactIndex))) return;
      state.selectedOpeningIndex = exactIndex !== null ? exactIndex : sources[Math.floor(Math.random() * sources.length)];
      state.assignedColour = colour;
      state.choosingColour = false;
      render(); processFlow(); return;
    }

    const exclude = state.consequence?.type === "move-handover" ? state.consequence.heldIndex : null;
    let candidates = activeReserveIndices(colour, exclude);
    if (exactIndex !== null) candidates = candidates.includes(exactIndex) ? [exactIndex] : [];
    if (!candidates.length) return;
    state.selectedReserveIndex = candidates[Math.floor(Math.random() * candidates.length)];
    state.assignedColour = colour;
    state.choosingColour = false;
    state.boardSelectionNotice = "";
    settleMoveHandoverChoice();
    // v19 distributes all four specials at the start of the game.
    render(); processFlow();
  }

  function clearSelection() {
    state.selectedBoardIndex = null;
    state.legalMoves = new Set();
    state.legalJumps = new Map();
    state.boardSelectionNotice = "";
  }

  function nextNormalTurn(current, chooser, protectedId = null) {
    // New actions already return their Keys; retain legacy snapshot compatibility.
    settleEarnedCornerOnGameEnd();
    // v19: keep Move/Jump legal while any ordinary reserves remain.
    if(ordinaryReserveIndices().length===0) {
      if(settings.finalFour&&eligibleFinalFour(state)){enterFinalFour(state,current);render();processFlow();return;}
      if (!finishQualificationForfeit()) {
        state.consequence=null;
        state.redeployPiece=null;
        state.selectedReserveIndex=null;
        state.assignedColour=null;
        clearSelection();
        finishDraw();
      }
      return;
    }
    state.phase = "main";
    state.currentPlayer = current;
    state.colourChooser = chooser;
    state.protectedPieceId = protectedId;
    state.choosingColour = true;
    state.assignedColour = null;
    state.selectedReserveIndex = null;
    state.consequence = null;
    state.redeployPiece = null;
    clearSelection();
    render(); processFlow();
  }

  function finishDraw() {
    if (state.winner !== null) return;
    settleEarnedCornerOnGameEnd();
    state.winner = "draw";
    state.choosingColour = false;
    stopClock(); maybeRecordResult();
    render();
    maybeOfferUpdate();
  }

  function afterOpeningPlacement(placer) {
    // Opening Four is setup only: complete all four corner placements before
    // the Lipfty take/accept decision becomes available.
    const next = other(placer);
    state.currentPlayer = next;
    state.colourChooser = placer;
    state.choosingColour = true;
    state.assignedColour = null;
    if (state.openingPlaced >= 4) {
      state.phase = "main";
      render(); processFlow();
      return;
    }

    // Once only one colour remains, the remaining corners have the same
    // final contents whichever source/corner is used first. Complete setup.
    const remainingAnchors = ANCHORS.filter(i => !state.board[i]);
    const remainingColours = ["black","white"].filter(c => state.openingRemaining[c] > 0);
    if (remainingAnchors.length > 0 && remainingColours.length === 1) {
      state.assignedColour = remainingColours[0];
      state.selectedOpeningIndex = CORNERS.find(i => state.openingReserve[i] === remainingColours[0]);
      state.choosingColour = false;
      placeOpening(remainingAnchors[0], true);
      return;
    }

    render(); processFlow();
  }

  function placeOpening(index, automatic = false) {
    if (state.phase !== "opening" || state.choosingColour || !ANCHORS.includes(index) || state.board[index]) return;
    if (!automatic) checkpoint();
    const colour = state.assignedColour;
    if (!colour || state.openingRemaining[colour] <= 0) return;
    if (state.selectedOpeningIndex === null || state.openingReserve[state.selectedOpeningIndex] !== colour) return;
    state.openingReserve[state.selectedOpeningIndex] = null;
    state.selectedOpeningIndex = null;
    state.board[index] = { id: nextPieceId++, colour, pinned: true, special: true, anchor: true };
    playTone("place");
    state.openingRemaining[colour] -= 1;
    state.openingPlaced += 1;
    state.assignedColour = null;
    afterOpeningPlacement(state.currentPlayer);
  }

  function resolveSwap(swap, exactIndex = null) {
    if(replayClock)return;
    if (!state.pendingSwap) return;
    if (exactIndex !== null && (swap || isComputer(state.pendingSwap.decider) || !activeReserveIndices().includes(exactIndex))) return;
    checkpoint();
    const { placer, decider } = state.pendingSwap;
    state.pendingSwap = null;
    state.positionDecisionMessage = `${playerName(decider)} chose ${swap ? "Take position" : "Accept"}. The first placement stays on the board.`;
    state.currentPlayer = swap ? placer : decider;
    state.colourChooser = swap ? decider : placer;
    state.choosingColour = exactIndex === null;
    state.selectedReserveIndex = exactIndex;
    state.assignedColour = exactIndex === null ? null : state.reserve.active[exactIndex];
    render();
    if (isComputer(decider)) showComputerOpeningDecision(swap);
    processFlow();
  }

  // Neither player may receive a second unplaced piece. Once both hold
  // one, the first holder may Place or Move; there is no legal Jump.
  // Place: first places, second must place, FIRST chooses next.
  // Move:  second must place, first must place, SECOND chooses next.
  function setHeldPieceForPlayer(player,held){
    state.currentPlayer=player;
    state.colourChooser=player;
    state.choosingColour=false;
    state.assignedColour=held.colour;
    state.selectedReserveIndex=held.kind==="reserve"?held.index:null;
    state.redeployPiece=held.kind==="jumped"?held.piece:null;
    clearSelection();
  }
  function finishTwoHeldPlacement(c){
    if(c.type==="two-held-choice"){
      state.consequence={...c,type:"two-held-force-second"};
      setHeldPieceForPlayer(c.second,c.secondHeld);
    } else if(c.type==="two-held-force-second"){
      nextNormalTurn(c.second,c.first,c.protectedPieceId);
      return;
    } else if(c.type==="two-held-move-second"){
      state.consequence={...c,type:"two-held-move-last"};
      setHeldPieceForPlayer(c.first,c.firstHeld);
    } else if(c.type==="two-held-move-last"){
      nextNormalTurn(c.first,c.second,c.protectedPieceId);
      return;
    } else throw Error("Unknown two-held placement stage");
    render();processFlow();
  }

  function placePiece(index) {
    if(replayClock)return;
    if (state.winner !== null || state.choosingColour || state.board[index]) return;
    if(state.finalFourPhase){placeFinalFour(index);return;}
    if(forbiddenPatternAction({type:'place',to:index})) {
      state.boardSelectionNotice='Illegal: you must return both Keys before completing a winning pattern.';
      render(); return;
    }
    checkpoint();
    state.positionDecisionMessage = "";

    if (state.redeployPiece) {
      state.board[index] = state.redeployPiece;
      countPlayedTurn();
      playTone("place");
      state.redeployPiece = null;
      if (finishWin()) return;
      const c = state.consequence;
      if(c?.type?.startsWith("two-held-")){
        finishTwoHeldPlacement(c);
        return;
      }
      return;
    }

    if (state.selectedReserveIndex === null || !state.assignedColour) return;
    const sourceIndex = state.selectedReserveIndex;
    const piece = consumeReserve(sourceIndex);
    if (!piece) return;
    state.board[index] = piece;
    countPlayedTurn();
    playTone("place");
    state.selectedReserveIndex = null;
    state.assignedColour = null;
    clearSelection();
    if (finishWin()) return;

    // Reserve-neutral Move: the chosen colour is a compulsory placement,
    // and the moved piece remains protected for the mover's next turn.
    if (state.consequence?.type==="neutral-move-place") {
      const c=state.consequence;
      nextNormalTurn(c.mover,c.responder,c.protectedPieceId);
      return;
    }

    // The first ordinary placement on the empty 6×6 can be accepted or taken
    // by the other player. Accept means the other player continues; Take
    // means they take this position and make the original placer continue.
    if (!state.swapDone && state.phase === "main" && !state.consequence) {
      const placer = state.currentPlayer;
      state.swapDone = true;
      state.pendingSwap = { placer, decider: other(placer), firstNormalIndex: index, colour: piece.colour };
      state.choosingColour = false;
      render(); processFlow(); return;
    }

    const c = state.consequence;
    if(c?.type?.startsWith("two-held-")){
      finishTwoHeldPlacement(c);
      return;
    }

    nextNormalTurn(other(state.currentPlayer), state.currentPlayer, null);
  }

  function canMoveOrJump() {
    return settings.version !== "learning" &&
      (!state.consequence || state.consequence.type==="two-held-choice") &&
      (state.selectedReserveIndex!==null || !!state.redeployPiece) &&
      !CORNERS.includes(state.selectedReserveIndex) && !placementOnlyNow();
  }

  // This is shared by the human click handler, the visible selectable rings,
  // and the advertised actions. A piece can never be shown as playable but
  // silently rejected by a different legality check.
  function boardPieceOptions(index) {
    const piece = state.board[index];
    if (!piece || !canMoveOrJump() || state.choosingColour || state.winner !== null ||
        piece.colour !== state.assignedColour || piece.pinned ||
        piece.id === state.protectedPieceId) return { moves: [], jumps: [] };
    const moves = ((state.consequence?.type==="two-held-choice" ||
      spacedMode() || activeReserveIndices(null, state.selectedReserveIndex).length)
      ? R.adjacentDestinations(state.board, index) : [])
      .filter(to=>!forbiddenPatternAction({type:'move',from:index,to}));
    const jumps = state.consequence?.type==="two-held-choice" ? [] : R.jumpDestinations(state.board, index).filter(j =>
      state.board[j.over] && !state.board[j.over].pinned &&
      state.board[j.over].colour !== piece.colour &&
      !forbiddenPatternAction({type:'jump',from:index,to:j.to,over:j.over}));
    return { moves, jumps };
  }

  function selectBoardPiece(index) {
    if (!canMoveOrJump() || state.choosingColour || state.winner !== null) return;
    const piece = state.board[index];
    if (!piece) return;
    if (state.selectedBoardIndex === index) { clearSelection(); render(); return; }
    const { moves, jumps } = boardPieceOptions(index);
    if (!moves.length && !jumps.length) {
      clearSelection();
      state.boardSelectionNotice = piece.colour !== state.assignedColour
        ? `Choose a ${colourName(state.assignedColour)} piece on the inner board, or Place the handed piece.`
        : piece.pinned ? "Pinned pieces cannot Move or Jump."
        : piece.id === state.protectedPieceId
        ? `That ${colourName(piece.colour)} piece is protected for this turn after the previous Move or Jump. Choose another highlighted piece or Place.`
        : "This piece has no legal Move or Jump destination. Choose another highlighted piece or Place.";
      render();
      return;
    }
    clearSelection();
    state.selectedBoardIndex = index;
    state.legalMoves = new Set(moves);
    state.legalJumps = new Map(jumps.map(j => [j.to, j]));
    render();
  }

  function moveOrJump(to) {
    if(replayClock)return;
    if (!canMoveOrJump()) return;
    const from = state.selectedBoardIndex;
    if (from === null) return;
    const jump = state.legalJumps.get(to) || null;
    const isJump = !!jump;
    if (!state.legalMoves.has(to) && !isJump) return;
    if(forbiddenPatternAction({type:isJump?'jump':'move',from,to,over:jump?.over})) {
      state.boardSelectionNotice='Illegal: both Keys must return before completing a winning pattern.';
      render(); return;
    }
    checkpoint();
    state.positionDecisionMessage = "";
    const piece = state.board[from];
    state.board[from] = null;
    state.board[to] = piece;
    countPlayedTurn();
    playTone(isJump ? "jump" : "move");
    clearSelection();
    const mover=state.currentPlayer, responder=other(mover);
    const jumped=isJump?state.board[jump.over]:null;
    if(isJump && !jumped)throw Error("Jumped piece missing");
    if(isJump)state.board[jump.over]=null;
    creditQualifyingAction(mover,isJump?"jump":"move",piece.colour);
    if(finishWin())return;

    if(state.consequence?.type==="two-held-choice"){
      // The first holder chose Move. Jump is forbidden when both hold pieces.
      if(isJump)throw Error("A second piece cannot be handed to a holder");
      const c=state.consequence;
      state.consequence={...c,type:"two-held-move-second",protectedPieceId:piece.id};
      state.protectedPieceId=piece.id;
      setHeldPieceForPlayer(c.second,c.secondHeld);
      render();processFlow();return;
    }

    const heldIndex=state.selectedReserveIndex, heldColour=state.assignedColour;
    if(!isJump && spacedMode()){
      // Ordinary Move never consumes the handed piece. It remains in the
      // ordinary reserve. Responder must Place one newly chosen reserve piece.
      state.consequence={type:"neutral-move-place",mover,responder,
        protectedPieceId:piece.id};
      state.currentPlayer=responder;
      state.colourChooser=mover;
      state.protectedPieceId=piece.id;
      state.selectedReserveIndex=null;
      state.assignedColour=null;
      state.choosingColour=true;
      render();processFlow();return;
    }
    if(!isJump){
      // Moving player keeps the handed piece, and chooses one new ordinary
      // reserve to hand to the opponent. Both will then hold one piece.
      state.consequence={type:"move-handover",mover,responder,
        heldIndex,heldColour,protectedPieceId:piece.id};
      state.currentPlayer=responder;
      state.colourChooser=mover;
      state.protectedPieceId=piece.id;
      state.selectedReserveIndex=null;
      state.assignedColour=null;
      state.choosingColour=true;
      render();processFlow();return;
    }

    // Jumping player keeps the handed reserve; opponent receives the exact
    // opposite-colour jumped piece. The opponent can Place or Move that
    // colour, but not Jump (both players are already holding a piece).
    state.consequence={type:"two-held-choice",origin:"jump",
      first:responder,second:mover,
      firstHeld:{kind:"jumped",piece:jumped,colour:jumped.colour},
      secondHeld:{kind:"reserve",index:heldIndex,colour:heldColour},
      protectedPieceId:piece.id};
    state.protectedPieceId=piece.id;
    setHeldPieceForPlayer(responder,state.consequence.firstHeld);
    render();processFlow();
  }

  function handleInner(index) {
    if(replayClock)return;
    if (state.pendingSwap || state.winner !== null ||
        isComputer(state.currentPlayer)) return;
    if (state.phase === "opening") { placeOpening(index); return; }
    if (state.choosingColour) return;
    if (state.selectedBoardIndex !== null && (state.legalMoves.has(index) || state.legalJumps.has(index))) { moveOrJump(index); return; }
    if (state.board[index]) { selectBoardPiece(index); return; }
    if (state.selectedBoardIndex !== null) return;
    placePiece(index);
  }

  // Bind a displayed Move/Jump target to its actual action. A stale target
  // click must never fall through to ordinary Place after selection changes.
  function handleRenderedDestination(to, from, kind, pieceId) {
    if(replayClock)return;
    if (state.pendingSwap || state.winner !== null || state.choosingColour ||
        isComputer(state.currentPlayer) || state.selectedBoardIndex !== from ||
        state.board[from]?.id !== pieceId) return;
    const matches = kind === "jump" ? state.legalJumps.has(to)
      : state.legalMoves.has(to) && !state.legalJumps.has(to);
    if (matches) moveOrJump(to);
  }

  function chooseExactReserve(displayIndex) {
    if(replayClock)return;
    if (!state.choosingColour || state.winner !== null || isComputer(state.colourChooser)) return;
    if (!activeReserveIndices().includes(displayIndex)) return;
    const colour = reserveColourAt(displayIndex);
    if (!colour) return;
    chooseColour(colour, displayIndex);
  }

  function winOptions(inactiveWinCells = blockedAnchors()) {
    return { ...ruleOptions(), inactiveWinCells };
  }

  function blockedAnchorsAfterReserveRemoval() { return []; }

  function patternsFor(options) {
    const blocked = new Set(options.inactiveWinCells || []);
    const patterns = options.spacedSquareOnly
      ? [...SPACED_SQUARES,...(options.spacedDiamondAlso ? SPACED_DIAMONDS : [])]
      : [...R.ORTHOGONAL_LINES,...R.DIAGONAL_LINES,
          ...(options.allowSquare ? R.TIGHT_SQUARES : [])];
    return patterns.filter(pattern => !pattern.some(i => blocked.has(i)));
  }

  function patternProgress(board, colour, inactiveWinCells = blockedAnchors()) {
    const weights = [0, 1, 5, 24, 5000];
    let score = 0;
    for (const pattern of patternsFor(winOptions(inactiveWinCells))) {
      let own = 0, blocked = false;
      for (const index of pattern) {
        const piece = board[index];
        if (!piece) continue;
        if (piece.colour !== colour) { blocked = true; break; }
        own += 1;
      }
      if (!blocked) score += weights[own];
    }
    return score;
  }

  function countImmediatePlacementWins(board, colour, inactiveWinCells = blockedAnchors()) {
    const options = winOptions(inactiveWinCells);
    let wins = 0;
    for (let to = 0; to < 36; to += 1) {
      if (board[to]) continue;
      const copy = [...board];
      copy[to] = { colour };
      if (gameWin(copy, options)) wins += 1;
    }
    return wins;
  }

  function centreScore(index) {
    const r = Math.floor(index / 6), c = index % 6;
    return 6 - (Math.abs(r - 2.5) + Math.abs(c - 2.5));
  }

  function boardAfterAction(action, removeJumped = false) {
    const board = state.board.map(piece => piece ? { ...piece } : null);
    if (action.type === "place") {
      board[action.to] = { colour: state.assignedColour, special: CORNERS.includes(state.selectedReserveIndex), pinned: CORNERS.includes(state.selectedReserveIndex) };
    } else {
      const piece = board[action.from];
      board[action.from] = null;
      board[action.to] = piece;
      if (removeJumped && action.type === "jump") board[action.over] = null;
    }
    return board;
  }

  function actionInactiveWinCells(action) {
    return action.type === "place"
      ? blockedAnchorsAfterReserveRemoval(state.selectedReserveIndex)
      : blockedAnchors();
  }

  function actionWouldWin(action) {
    // Only players with both returned specials can win. A Jump is
    // evaluated after removing the jumped piece, just as in live play.
    return bothSpecialsReturned() &&
      !!gameWin(boardAfterAction(action,true),winOptions(actionInactiveWinCells(action)));
  }

  function enumerateComputerActions() {
    const actions = [];
    if (state.selectedReserveIndex !== null || state.redeployPiece) {
      for (let to = 0; to < 36; to += 1) if (!state.board[to]) actions.push({ type:"place", to });
    }
    if (!canMoveOrJump()) return actions.filter(a=>!forbiddenPatternAction(a));
    for (let from = 0; from < 36; from += 1) {
      const piece = state.board[from];
      if (!piece || piece.colour !== state.assignedColour || piece.pinned || piece.id === state.protectedPieceId) continue;
      if (state.consequence?.type==="two-held-choice" || spacedMode() || activeReserveIndices(null,state.selectedReserveIndex).length)
        R.adjacentDestinations(state.board, from).forEach(to => actions.push({ type:"move", from, to }));
      if(state.consequence?.type!=="two-held-choice")
        R.jumpDestinations(state.board, from)
          .filter(j => state.board[j.over] && !state.board[j.over].pinned && state.board[j.over].colour !== piece.colour)
          .forEach(j => actions.push({ type:"jump", from, to:j.to, over:j.over }));
    }
    return actions.filter(a=>!forbiddenPatternAction(a));
  }

  function positionalActionScore(action, expert = false) {
    const board = boardAfterAction(action, true);
    const inactive = actionInactiveWinCells(action);
    let score = patternProgress(board, state.assignedColour, inactive) * 6 + centreScore(action.to);
    if (action.type === "jump") score += 2;
    else if (action.type === "move") score += 1;
    // Being able to win at all is worth far more than cosmetic pattern score.
    const flags=state.completedRequirements[state.currentPlayer];
    if((action.type==="move"||action.type==="jump") &&
       qualifiesForSpecial(state.currentPlayer,action.type,state.assignedColour)) score+=28000;

    // The action list already excludes forbidden new patterns. Avoid
    // scoring obsolete, disallowed formations as desirable outcomes.
    if (expert) {
      const risks = ["black","white"].map(colour => countImmediatePlacementWins(board, colour, inactive));
      // After an ordinary placement the computer will choose the opponent's
      // next colour, so it can select the safer colour. After Move/Jump the
      // responder chooses for themselves, so assume they take the more dangerous one.
      const receiverRisk = action.type === "place" ? Math.min(...risks) : Math.max(...risks);
      score -= (state.qualified[other(state.currentPlayer)] ? receiverRisk : 0) * 900;
    }
    return score;
  }

  // v19.0.5 Expert: evaluate the *recipient's* options rather than only
  // rewarding four-in-a-row progress. Ordinary colours belong to neither
  // player, so handing an opponent a useful Jump is often a worse decision
  // than making an immediate Move ourselves.
  //
  // These are bounded, one-turn tactical estimates, not exhaustive search.
  // The production rules still decide legality and execute every action.
  function expertFormsPattern(board, to, colour, from = -1, over = -1) {
    const patterns = patternsAt(to);
    return patterns.some(pattern => pattern.every(i => i === to ||
      (i !== from && i !== over && board[i]?.colour === colour)));
  }

  function expertLegalPlacements(board, colour, player) {
    let count = 0, wins = 0;
    const qualified = bothSpecialsReturned(player);
    for (let to = 0; to < 36; to++) {
      if (board[to]) continue;
      const makesFour = expertFormsPattern(board, to, colour);
      if (makesFour && !qualified) continue;
      count++;
      if (makesFour) wins++;
    }
    return { count, wins };
  }

  function expertBoardOptions(board, colour, player, protectedId = null, moveAllowed = true) {
    const qualified = bothSpecialsReturned(player);
    let moves = 0, jumps = 0;
    for (let from = 0; from < 36; from++) {
      const piece = board[from];
      if (!piece || piece.colour !== colour || piece.pinned || piece.id === protectedId) continue;
      if (moveAllowed && moves < 2) {
        for (const to of R.adjacentDestinations(board, from)) {
          if (!qualified && expertFormsPattern(board, to, colour, from)) continue;
          moves++;
          if (moves >= 2) break;
        }
      }
      if (jumps < 2) {
        for (const jump of R.jumpDestinations(board, from)) {
          const over = board[jump.over];
          if (!over || over.colour === colour || over.pinned) continue;
          if (!qualified && expertFormsPattern(board, jump.to, colour, from, jump.over)) continue;
          jumps++;
          if (jumps >= 2) break;
        }
      }
      if (moves >= 2 && jumps >= 2) break;
    }
    return {moves, jumps};
  }

  function expertHandedDanger(board, recipient, colour, protectedId = null, allowMove = true) {
    const placement = expertLegalPlacements(board, colour, recipient);
    if (!placement.count) return -12000; // choosing this colour forces a forfeit
    const ready = bothSpecialsReturned(recipient);
    if (ready && placement.wins) return 20000 + placement.wins * 50;
    const options = expertBoardOptions(board, colour, recipient, protectedId, allowMove);
    // Opponent-colour choices matter: reward opportunities that really earn
    // the remaining special, not non-qualifying actions of the wrong colour.
    const jumpWeight = qualifiesForSpecial(recipient,"jump",colour) ? 1500 : 65;
    const moveWeight = qualifiesForSpecial(recipient,"move",colour) ? 310 : 25;
    return options.jumps * jumpWeight + options.moves * moveWeight;
  }

  function expertOpportunityScore(board, player, protectedId = null) {
    const values = ["black","white"].map(colour =>
      expertBoardOptions(board, colour, player, protectedId));
    const jumps = values.map((v,i) => v.jumps *
      (qualifiesForSpecial(player,"jump",["black","white"][i]) ? 165 : 25));
    const moves = values.map((v,i) => v.moves *
      (qualifiesForSpecial(player,"move",["black","white"][i]) ? 42 : 8));
    // A handover must be useful for either colour, not only one lucky colour.
    return Math.min(...jumps)*2 + Math.max(...jumps) +
      Math.min(...moves)*2 + Math.max(...moves);
  }

  // Keep the expensive reply-aware calculation bounded on phones. Take
  // promising candidates of EACH kind, not just the current highest type:
  // otherwise an attractive early Move can crowd out defensive placements.
  function expertShortlist(actions) {
    if (actions.length <= 30) return actions;
    const top = [];
    for (const type of ["jump","move","place"]) {
      const group = actions.filter(a=>a.type===type).map(a=>({
        action:a,
        score:centreScore(a.to) +
          patternProgress(boardAfterAction(a,true),state.assignedColour) * .4 +
          (type==="jump"&&qualifiesForSpecial(state.currentPlayer,"jump",state.assignedColour) ? 1600 : 0) +
          (type==="move"&&qualifiesForSpecial(state.currentPlayer,"move",state.assignedColour) ? 300 : 0)
      })).sort((a,b)=>b.score-a.score);
      top.push(...group.slice(0,10).map(x=>x.action));
      // Include distant or edge moves, which can break Jump threats even
      // when their immediate positional score is low.
      if (group.length>10) {
        const step=Math.max(1,Math.floor((group.length-10)/3));
        for(let k=10;k<group.length&&top.filter(x=>x.type===type).length<13;k+=step)
          top.push(group[k].action);
      }
    }
    return top;
  }

  function expertActionScore(action) {
    const board = boardAfterAction(action, true);
    const self = state.currentPlayer, opponent = other(self);
    let score = centreScore(action.to) + patternProgress(board, state.assignedColour) * 1.5;
    if (action.type === "jump" && qualifiesForSpecial(self,"jump",state.assignedColour)) score += 2450;
    if (action.type === "move" && qualifiesForSpecial(self,"move",state.assignedColour)) score += 440;
    if (action.type === "jump") score += 90;
    if (action.type === "move") score += 20;

    const movedId = action.type === "place" ? null : state.board[action.from]?.id;
    score += expertOpportunityScore(board, self) * .7;
    const allowed = ["black","white"].filter(colour =>
      reserveCount(colour) - (state.assignedColour === colour ? 1 : 0) > 0);
    const dangers = allowed.map(colour => expertHandedDanger(board, opponent, colour, movedId));
    if (dangers.length) {
      // After Place we choose the opponent's colour; after Move/Jump the
      // responder chooses their own mandatory placement colour or piece.
      const threat = action.type === "place" ? Math.min(...dangers) : Math.max(...dangers);
      score -= threat * (action.type === "place" ? .95 : .42);
    }
    // The responder gets first compulsory placement after Move/Jump. If an
    // already-qualified responder can win with it, avoid that action.
    if (action.type !== "place" && bothSpecialsReturned(opponent)) {
      const responderColours = action.type === "jump"
        ? [state.assignedColour, state.board[action.over]?.colour]
        : allowed;
      if (responderColours.some(colour => colour && expertLegalPlacements(board, colour, opponent).wins))
        score -= 25000;
    }
    return score;
  }

  function expertChooseHandedColour(colours, selfPlacement) {
    const recipient = state.currentPlayer;
    if (!selfPlacement) {
      return chooseBestByScore(colours, colour =>
        expertHandedDanger(state.board, recipient, colour, state.protectedPieceId,
          (spacedMode() || ordinaryReserveIndices().length > 1)), false);
    }
    // Move consequence: *we* place the extra reserve piece first. Choose a
    // colour with at least one legal square and the best safe placement.
    return chooseBestByScore(colours, colour => {
      let best = -Infinity;
      for (let to = 0; to < 36; to++) {
        if (state.board[to]) continue;
        if (!bothSpecialsReturned(recipient) && expertFormsPattern(state.board,to,colour)) continue;
        const board = [...state.board];board[to] = {colour};
        const opponent = other(recipient);
        const risk = ["black","white"].map(c =>
          expertHandedDanger(board, opponent, c, state.protectedPieceId));
        best = Math.max(best, centreScore(to) * 2 +
          expertOpportunityScore(board, recipient) * .5 - Math.max(...risk) * .3 +
          (bothSpecialsReturned(recipient) && expertFormsPattern(state.board,to,colour) ? 30000 : 0));
      }
      return best;
    }, true);
  }

  function chooseBestByScore(items, scoreOf, highest = true) {
    if (!items.length) return null;
    let bestScore = highest ? -Infinity : Infinity;
    let best = [];
    for (const item of items) {
      const score = scoreOf(item);
      const better = highest ? score > bestScore : score < bestScore;
      if (better) { bestScore = score; best = [item]; }
      else if (score === bestScore) best.push(item);
    }
    return best[Math.floor(Math.random() * best.length)];
  }

  function computerChooseColour() {
    if(replayClock)return;
    if (!isComputer(state.colourChooser) || !state.choosingColour) return;

    if (state.phase === "opening") {
      const colours = availableChoiceColours();
      if (!colours.length) { finishDraw(); return; }
      chooseColour(colours[Math.floor(Math.random() * colours.length)]);
      return;
    }

    const colours = availableChoiceColours();
    if (!colours.length) { finishDraw(); return; }
    if (settings.level === "beginner") {
      chooseColour(colours[Math.floor(Math.random() * colours.length)]);
      return;
    }

    if(state.finalFourPhase){chooseColour(finalFourDecision(state).colour);return;}

    // The mover chooses the extra reserve FOR their opponent, who may Place
    // or Move while both players hold one piece.
    const selfPlacement = false;

    if (settings.level === "standard") {
      const chosenColour = chooseBestByScore(colours, colour => {
        const wins = countImmediatePlacementWins(state.board, colour);
        return (state.qualified[state.currentPlayer] ? wins * 1000 : 0) + patternProgress(state.board, colour);
      }, selfPlacement);
      chooseColour(chosenColour);
      return;
    }

    // Expert uses the actual colour recipient and possible Move/Jump actions.
    if (settings.level === "expert") {
      const chosen = expertChooseHandedColour(colours,selfPlacement);
      if (chosen) chooseColour(chosen);
    }
  }

  function computerPlay() {
    if(replayClock)return;
    if (!isComputer(state.currentPlayer) || state.choosingColour || state.winner !== null) return;
    if(state.finalFourPhase){
      const empties=legalEmptySquares();
      if(!empties.length){finishIllegalActionForfeit();return;}
      placePiece(settings.level==="beginner"?empties[Math.floor(Math.random()*empties.length)]:finalFourDecision(state).to);return;
    }
    if (state.phase === "opening") {
      const choices = ANCHORS.filter(i => !state.board[i]);
      placeOpening(choices[Math.floor(Math.random()*choices.length)]);
      return;
    }

    if (state.redeployPiece && state.consequence?.type!=="two-held-choice") {
      const empties = legalEmptySquares(state.redeployPiece.colour);
      if (!empties.length) { finishIllegalActionForfeit(); return; }
      if (settings.level === "beginner") {
        placePiece(empties[Math.floor(Math.random()*empties.length)]);
        return;
      }
      const colour = state.redeployPiece.colour;
      const winning = empties.filter(to => {
        const board = [...state.board]; board[to] = { colour };
        return state.qualified[state.currentPlayer] && !!gameWin(board, ruleOptions());
      });
      const pool = winning.length ? winning : empties;
      const chosen = winning.length ? pool[Math.floor(Math.random()*pool.length)] :
        chooseBestByScore(pool, to => {
          const board = [...state.board]; board[to] = { colour };
          return settings.level === "expert" ?
            centreScore(to) + expertOpportunityScore(board,state.currentPlayer) * .6 -
            expertOpportunityScore(board,other(state.currentPlayer),state.protectedPieceId) * .7 +
            patternProgress(board,colour) :
            patternProgress(board, colour) * 6 + centreScore(to);
        }, true);
      placePiece(chosen);
      return;
    }

    const actions = enumerateComputerActions();
    if (!actions.length) {
      if(noLegalBoardAction())finishIllegalActionForfeit();
      else finishDraw();
      return;
    }
    if (settings.level === "beginner") {
      const action = actions[Math.floor(Math.random()*actions.length)];
      if (action.type === "place") placePiece(action.to);
      else { selectBoardPiece(action.from); moveOrJump(action.to); }
      return;
    }

    const wins = actions.filter(actionWouldWin);
    const candidates = wins.length ? wins : actions;
    // Difficulty 2 also evaluates the next player's winning replies.
    // Shared colours make greedy line-building an unsafe default.
    const action = wins.length
      ? candidates[Math.floor(Math.random()*candidates.length)]
      : chooseBestByScore(settings.level === "expert" ? expertShortlist(candidates) : candidates,
          candidate => settings.level === "expert"
            ? expertActionScore(candidate) : positionalActionScore(candidate, true), true);
    if (action.type === "place") placePiece(action.to);
    else { selectBoardPiece(action.from); moveOrJump(action.to); }
  }

  function firstSquareStrength(index) {
    if (!Number.isInteger(index)) return 0;
    return patternsFor(ruleOptions()).filter(pattern => pattern.includes(index)).length;
  }

  function computerSwapDecision() {
    if (!state.pendingSwap) return false;
    if (settings.level === "beginner") return Math.random() < 0.5;
    const strength = firstSquareStrength(state.pendingSwap.firstNormalIndex);
    if (settings.level === "expert") return strength >= 7;
    return strength >= 8;
  }

  function autoChooseOnlyColour() {
    if (!state || state.winner !== null || state.pendingSwap || !state.choosingColour ||
        state.phase !== "main") return false;
    const colours = availableChoiceColours();
    if (colours.length !== 1) return false;
    const exclude = state.consequence?.type === "move-handover" ? state.consequence.heldIndex : null;
    const sources = activeReserveIndices(colours[0], exclude);
    if (!sources.length) return false;
    state.selectedReserveIndex = sources[Math.floor(Math.random() * sources.length)];
    state.assignedColour = colours[0];
    state.choosingColour = false;
    settleMoveHandoverChoice();
    clearSelection();
    return true;
  }

  function processFlow() {
    if(replayClock)return;
    clearTimeout(timer);
    // Wait for the player to acknowledge the computer's opening decision.
    if (openingDecisionPending) return;
    // Resolve forced colour handovers before assigning the decision clock.
    // No checkpoint: Undo should return to a meaningful player decision.
    const automatic = autoChooseOnlyColour();
    // A player cannot pass a compulsory turn when all destinations are illegal.
    if(noLegalBoardAction()) { finishIllegalActionForfeit(); return; }
    syncClock();
    if (automatic) render();
    if (state.winner !== null) return;
    const shortDelay = settings.animations ? 180 : 0;
    // Delay only visible computer board actions, not colour/Accept decisions.
    // Re-running processFlow() after each board action also delays each
    // compulsory placement individually. Animations do not alter this setting.
    const playDelay = [0,1,2,3].includes(Number(settings.computerDelay)) ?
      Number(settings.computerDelay) * 1000 : 2000;
    if (state.pendingSwap) {
      if (isComputer(state.pendingSwap.decider)) timer = setTimeout(()=>resolveSwap(computerSwapDecision()), shortDelay);
      return;
    }
    if (state.choosingColour && isComputer(state.colourChooser)) { timer = setTimeout(computerChooseColour, shortDelay); return; }
    if (!state.choosingColour && isComputer(state.currentPlayer)) { timer = setTimeout(computerPlay, playDelay); }
  }

  // Report only genuinely legal board actions for the currently handed colour.
  // This mirrors selectBoardPiece() and enumerateComputerActions(), including
  // the extra reserve needed for Move and the end of the ordinary reserve phase.
  function currentBoardActions() {
    const options = [];
    if (!state.choosingColour && (state.selectedReserveIndex !== null || state.redeployPiece) &&
        legalEmptySquares().length) options.push("Place");
    if (!canMoveOrJump() || state.choosingColour || !state.assignedColour) return options;
    let canMove = false, canJump = false;
    for (let index = 0; index < state.board.length; index++) {
      const options = boardPieceOptions(index);
      if (options.moves.length) canMove = true;
      if (options.jumps.length) canJump = true;
      if (canMove && canJump) break;
    }
    if (canMove) options.push("Move");
    if (canJump) options.push("Jump");
    return options;
  }

  function statusText() {
    const explanation=state.winner===null && !state.pendingSwap ? state.positionDecisionMessage : "";
    // Never call an optional Place-or-Move decision a compulsory placement.
    // The exact action is already stated in the turn message below.
    return (explanation ? explanation + " " : "") + turnStatusText()
      + (state.winner === null && state.boardSelectionNotice ? ` ${state.boardSelectionNotice}` : "");
  }
  function turnStatusText() {
    if (state.winner === "draw" && state.finalFourPhase && !state.winType) return "Draw — all four Keys played without a win.";
    if (state.winner === "draw") return state.winType==="double-qualification"
      ? "Neither player completed both Move and Jump. No winner."
      : state.winType==="time-unqualified" ? "Clock expired. Neither player eligible to win."
      : "Draw — no playable reserve piece remains without a win.";
    if (state.winner !== null) {
      if (state.winType === "illegal-action-forfeit")
        return `${playerName(state.winner)} wins: opponent could not make a legal required action.`;
      if (state.winType === "qualification") return `${playerName(state.winner)} wins: opponent did not complete both Move and Jump before all ordinary reserves ran out.`;
      if (state.winType === "time") return `${playerName(state.winner)} wins on time.`;
      return `${playerName(state.winner)} wins${state.winType === "tight-square" ? " with a tight square" : state.winType === "compact-diamond" ? " with a compact diamond" : state.winType === "diamond" ? " with a spaced diamond" : state.winType === "square" ? (spacedMode() ? " with a spaced square" : " with a square") : " with four in a row"}.`;
    }
    if(state.finalFourPhase){const stage=finalFourTurn(state);return `Final Four ${stage}/4 — ${state.choosingColour?playerName(state.colourChooser)+": choose a Key for "+playerName(state.currentPlayer):playerName(state.currentPlayer)+": PLACE the "+colourName(state.assignedColour)+" Key"}.`;}
    if (state.pendingSwap) return `${playerName(state.pendingSwap.decider)}: accept the first placement or take the position?`;
    if (state.phase === "opening") {
      if (state.choosingColour) return `${playerName(state.colourChooser)}: choose the colour ${playerName(state.currentPlayer)} must place as an Opening Four piece.`;
      return `${playerName(state.currentPlayer)}: place the ${colourName(state.assignedColour)} Opening Four piece on any empty 6×6 corner.`;
    }
    if (!state.choosingColour && state.selectedBoardIndex !== null && !isComputer(state.currentPlayer)) {
      const targets = [state.legalMoves.size ? "Move" : null, state.legalJumps.size ? "Jump" : null].filter(Boolean).join(" or ");
      return `${playerName(state.currentPlayer)}: ${colourName(state.assignedColour)} piece selected. Choose a labelled ${targets} destination, or click the selected piece again to cancel.`;
    }
    const c=state.consequence;
    if(c?.type==="neutral-move-place") {
      if(state.choosingColour)
        return `${playerName(c.mover)}: choose a reserve colour for ${playerName(c.responder)}, who must Place it after the Move.`;
      return `${playerName(c.responder)}: MUST PLACE the ${colourName(state.assignedColour)} piece. Then choose the next colour for ${playerName(c.mover)}.`;
    }
    if(c?.type==="move-handover")
      return `${playerName(c.mover)}: choose one ordinary reserve piece for ${playerName(c.responder)}. Both players will then hold one piece.`;
    if(c?.type==="two-held-choice") {
      const otherName=playerName(c.second), name=playerName(c.first), colour=colourName(c.firstHeld.colour);
      if(!currentBoardActions().includes("Move"))
        return `${name}: MUST PLACE your held ${colour}; no legal Move is available. ${otherName} must then Place. You choose the next piece for ${otherName}.`;
      return `${name}: PLACE or MOVE your held ${colour}. Place: ${otherName} must then Place; you choose next. Move: ${otherName} must Place, then you must Place; ${otherName} chooses next. No Jump.`;
    }
    if(c?.type==="two-held-force-second")
      return `${playerName(c.second)}: MUST PLACE your held ${colourName(c.secondHeld.colour)}. ${playerName(c.first)} chooses the next piece for you.`;
    if(c?.type==="two-held-move-second")
      return `${playerName(c.second)}: MUST PLACE your held ${colourName(c.secondHeld.colour)} after ${playerName(c.first)}'s Move. ${playerName(c.first)} must then Place.`;
    if(c?.type==="two-held-move-last")
      return `${playerName(c.first)}: MUST PLACE your held ${colourName(c.firstHeld.colour)}. ${playerName(c.second)} then chooses the next piece for you.`;
    if (state.choosingColour) return ordinaryReserveIndices(state.consequence?.heldIndex).length
      ? !state.swapDone && state.heldCorners.every(piece=>piece===null)
        ? spacedMode()
          ? `${playerName(state.colourChooser)}: choose the first colour for ${playerName(state.firstPlacer)}. Both players hold two unassigned Keys.`
          : `${playerName(state.colourChooser)}: choose the first colour for ${playerName(state.firstPlacer)}. Both players already hold one Red Jump and one Blue Move Key.`
        : `${playerName(state.colourChooser)}: choose a reserve piece/colour for ${playerName(state.currentPlayer)}.`
      : "No ordinary reserve piece remains.";
    if (state.redeployPiece) return `${playerName(state.currentPlayer)}: place the jumped ${colourName(state.redeployPiece.colour)} piece on any empty square.`;
    const actions = currentBoardActions();
    if (!actions.length) return `${playerName(state.currentPlayer)}: no legal board action remains.`;
    if (actions.length === 1 && actions[0] === "Place")
      return `${playerName(state.currentPlayer)}: place the ${colourName(state.assignedColour)} piece on any empty square.`;
    const choices = actions.length === 3 ? actions.join(", ").replace(", Jump", " or Jump") : actions.join(" or ");
    return `${playerName(state.currentPlayer)}: ${choices} using ${colourName(state.assignedColour)}.`;
  }

  function renderPiece(colour, special=false, locked=false) {
    const s = document.createElement("span");
    s.className = `piece piece--${colour}${special ? " piece--special" : ""}${locked ? " piece--locked" : ""}`;
    return s;
  }

  function renderBoard() {
    boardEl.replaceChildren();
    const winning = new Set(state.winningCells);
    for (let d=0; d<64; d++) {
      const dr=Math.floor(d/8), dc=d%8, inner=dr>=1&&dr<=6&&dc>=1&&dc<=6;
      const btn=document.createElement("button"); btn.type="button"; btn.className="cell";
      btn.classList.add((dr+dc)%2 ? "dark" : "light");
      if (!inner) {
        btn.classList.add("reserve-cell");
        if (state.phase === "opening") btn.classList.add("reserve-cell--setup");
        const slot=CORNERS.indexOf(d), active=state.reserve.active[d], locked=state.reserve.locked[d];
        if (slot >= 0) {
          const player=d<8?1:0;
          const kind=d===keyCorner(player,"move")?"move":"jump";
          const action=kind==="move"?"Move":"Jump";
          const colour=state.reserve.locked[d];
          const title=`${playerName(player)} — ${action} Key (${kind==="move"?"right":"left"}-hand corner): ${colour?colourName(colour)+(state.finalFourPhase?" available":" returned"):state.finalFourPhase?"played":"not returned"}`;
          btn.classList.add("key-corner");
          btn.setAttribute("aria-label",title);
          btn.title=title;
          const selectable=state.finalFourPhase&&state.winner===null&&state.choosingColour&&!isComputer(state.colourChooser)&&activeReserveIndices().includes(d);
          btn.disabled=!selectable;
          if(colour){
            const piece=renderPiece(colour,true);btn.appendChild(piece);
            if(selectable){btn.classList.add("selectable");piece.classList.add("piece--available-reserve");btn.addEventListener("click",()=>chooseExactReserve(d));}
            if(state.finalFourPhase&&state.winner===null&&!state.choosingColour&&state.selectedReserveIndex===d)piece.classList.add("piece--active-reserve");
          }
          const label=document.createElement("span");
          label.className="key-corner-label";
          label.textContent=action;
          btn.appendChild(label);
          boardEl.appendChild(btn);continue;
        }
        const openingTop = state.phase === "opening" ? state.openingReserve[d] : null;
        if (openingTop) {
          btn.classList.add("corner-stack");
          const bottom = renderPiece(locked, true, true);
          bottom.classList.add("piece--stack-bottom");
          btn.appendChild(bottom);
          const top = renderPiece(openingTop, true);
          top.classList.add("piece--stack-top");
          if (state.winner === null && !state.choosingColour && state.selectedOpeningIndex === d) top.classList.add("piece--active-reserve");
          btn.appendChild(top);
          btn.setAttribute("aria-label", `Two ${colourName(openingTop)} special pieces; top piece for Opening Four`);
          if (state.choosingColour && state.winner === null && !isComputer(state.colourChooser)) {
            btn.classList.add("selectable");
            top.classList.add("piece--available-reserve");
            btn.addEventListener("click", () => chooseExactReserve(d));
          }
          boardEl.appendChild(btn);
          continue;
        }
        if (active) {
          const held = state.consequence?.type === "move-handover" ? state.consequence.heldIndex : null;
          const available = activeReserveIndices(null, held).includes(d);
          const reservePiece = renderPiece(active, slot>=0, slot>=0 && !available);
          if (state.winner === null && !state.pendingSwap && !state.choosingColour && !state.redeployPiece && state.selectedReserveIndex === d) reservePiece.classList.add("piece--active-reserve");
          btn.appendChild(reservePiece);
          if (slot>=0) btn.title=available ? "Special: Place only; permanently fixed once placed" : "Special unavailable while ordinary reserve choices remain";
          if (state.winner===null && state.pendingSwap && available && !isComputer(state.pendingSwap.decider)) {
            btn.classList.add("selectable"); reservePiece.classList.add("piece--available-reserve");
            btn.setAttribute("aria-label", `Accept and select this ${colourName(active)} reserve piece`);
            btn.addEventListener("click",()=>resolveSwap(false,d));
          }
          if (state.winner===null && state.choosingColour && state.phase==="main" && !isComputer(state.colourChooser) && availableChoiceColours().includes(active)) {
            const held=state.consequence?.type==="move-handover"?state.consequence.heldIndex:null;
            if (d!==held && available) { btn.classList.add("selectable"); reservePiece.classList.add("piece--available-reserve"); btn.addEventListener("click",()=>chooseExactReserve(d)); }
          }
        } else if (locked) {
          btn.appendChild(renderPiece(locked,true,true));
          btn.title="Returned Key — not playable";
        } else btn.classList.add("empty-reserve");
        if (slot>=0 && state.releasedCorners[slot]) btn.classList.add("released-corner");
      } else {
        const r=dr-1,c=dc-1,index=r*6+c; btn.classList.add("play-cell");
        if (winning.has(index)) btn.classList.add("winner");
        if (state.phase==="opening" && ANCHORS.includes(index) && !state.board[index] && !state.choosingColour) {
          btn.classList.add("place-target", "opening-corner-target");
          btn.setAttribute("aria-label", `Place ${colourName(state.assignedColour)} Opening Four piece here`);
        }
        if (state.selectedBoardIndex===index) btn.classList.add("selected");
        const targetKind = state.legalJumps.has(index) ? "jump" : state.legalMoves.has(index) ? "move" : null;
        if (targetKind) {
          btn.classList.add(targetKind+"-target");
          const action = targetKind === "jump" ? "Jump" : "Move";
          btn.title = action+" selected piece here";
          btn.setAttribute("aria-label",btn.title);
        }
        if (state.winner === null && !state.pendingSwap && state.phase==="main" && !state.choosingColour && state.selectedBoardIndex === null && !state.board[index] && (state.selectedReserveIndex!==null || state.redeployPiece) &&
            legalEmptySquares().includes(index)) btn.classList.add("place-target");
        const p=state.board[index];
        if (p) {
          // Make playable pieces distinguishable from the temporarily protected
          // piece. Keep protected pieces tappable so the player gets a reason,
          // rather than an apparently broken click.
          if (state.winner === null && !state.pendingSwap && !state.choosingColour &&
              !isComputer(state.currentPlayer) &&
              (!state.consequence || state.consequence.type==="two-held-choice") &&
              p.colour === state.assignedColour) {
            const options = boardPieceOptions(index);
            if (options.moves.length || options.jumps.length) {
              btn.classList.add("board-piece-selectable");
              btn.setAttribute("aria-label", `Select ${colourName(p.colour)} piece to ${
                options.moves.length && options.jumps.length ? "Move or Jump" :
                options.jumps.length ? "Jump" : "Move"}`);
            } else if (p.id === state.protectedPieceId) {
              btn.classList.add("board-piece-protected");
              btn.setAttribute("aria-label", `${colourName(p.colour)} piece, protected for this turn`);
              btn.title = "Temporarily protected — cannot Move or Jump this turn";
            }
          }
          const boardPiece=renderPiece(p.colour,p.special);
          if (state.winner===null && state.pendingSwap?.firstNormalIndex===index) boardPiece.classList.add("piece--active-reserve");
          btn.appendChild(boardPiece);
        }
        if (state.winner===null && state.pendingSwap?.firstNormalIndex===index && !isComputer(state.pendingSwap.decider)) {
          btn.setAttribute("aria-label", "Take position — keep the first ordinary piece here");
          btn.addEventListener("click",()=>resolveSwap(true));
        } else if (targetKind) {
          const from=state.selectedBoardIndex, pieceId=state.board[from]?.id;
          btn.addEventListener("click",()=>handleRenderedDestination(index,from,targetKind,pieceId));
        } else btn.addEventListener("click",()=>handleInner(index));
      }
      boardEl.appendChild(btn);
    }
  }

  // Display ordinary unplaced pieces only (never the Red/Blue qualification
  // specials). Follow the actual exchange state, not the visible reserve tile:
  // both players may simultaneously hold a piece during a Move or Jump.
  function ordinaryPiecesHeld(s=state) {
    const held=[null,null];
    if(s.phase!=="main" || s.finalFourPhase) return held;
    const c=s.consequence;
    if(c?.type==="move-handover") {
      held[c.mover]=c.heldColour;
      return held;
    }
    if(c?.type?.startsWith("two-held-")) {
      if(["two-held-choice","two-held-move-second","two-held-move-last"].includes(c.type))
        held[c.first]=c.firstHeld?.colour;
      if(["two-held-choice","two-held-force-second","two-held-move-second"].includes(c.type))
        held[c.second]=c.secondHeld?.colour;
      return held;
    }
    if(!s.choosingColour && !s.pendingSwap &&
       ((s.selectedReserveIndex!==null && !CORNERS.includes(s.selectedReserveIndex)) || s.redeployPiece))
      held[s.currentPlayer]=s.redeployPiece?.colour || s.assignedColour;
    return held;
  }

  function renderOrdinaryHeldPieces() {
    const held=ordinaryPiecesHeld();
    for(let player=0;player<2;player++) {
      const colour=held[player];
      const token=el("held-piece-token-"+player);
      token.className="piece held-pieces__token"+
        (colour ? " piece--"+colour : " held-pieces__token--empty");
      token.style.backgroundColor=colour ? colourCss(colour) : "";
      el("held-piece-name-"+player).textContent=playerName(player);
      el("held-piece-status-"+player).textContent=colour ? colourName(colour)+" held" : "None";
      token.title=colour ? colourName(colour)+" ordinary piece held" : "No ordinary piece held";
    }
  }

  function renderQualificationPanel() {
    for(let player=0;player<2;player++){
      const flags=state.completedRequirements[player];
      const held=state.heldRequirements[player];
      const nameEl=el("qualification-name-"+player);
      nameEl.textContent=`${playerName(player)} (${state.turnCounts[player]})`;
      nameEl.title="Total turns played, including compulsory placements";
      for(const kind of ["move","jump"]){
        const colour=held[kind]?.colour || state.sharedQualificationColours?.[kind] ||
          (kind==="move"?"white":"black");
        const label=spacedMode() && !state.sharedQualificationColours
          ? `${colourName(colour)} Key (action not set yet)`
          : `${colourName(colour)} ${kind==="move"?"Move":"Jump"} Key`;
        const token=el("qualification-"+kind+"-piece-"+player);
        const returned=flags[kind]&&!held[kind];
        token.className="piece piece--special qualification-token piece--"+colour+
          (flags[kind]?" qualification-token--returned":"")+
          (returned?" qualification-token--corner-returned":"");
        token.style.backgroundColor=colourCss(colour);
        token.title=label+(returned?" earned and returned":" needed");
      }
      const mapping=state.sharedQualificationColours;
      const desc=spacedMode() && !mapping
        ? "First Move/Jump will set both Key colours"
        : [
          colourName(mapping?.move || "white")+" Move Key "+(flags.move?"✓":"needed"),
          colourName(mapping?.jump || "black")+" Jump Key "+(flags.jump?"✓":"needed")
        ].join(" · ");
      el("qualification-status-"+player).textContent=desc+(bothSpecialsReturned(player)?" — Unlocked":"");
    }
  }

  function render() {
    if(replayClock)return;
    applyColours();
    renderQualificationPanel();
    el("qualification-help").textContent = spacedMode()
      ? state.sharedQualificationColours
        ? `${colourName(state.sharedQualificationColours.move)} Move + ${colourName(state.sharedQualificationColours.jump)} Jump earn Keys. Other Moves/Jumps remain legal. Keys return immediately: Move right, Jump left. Return both to unlock victory.`
        : "Each player holds one Key of each colour. The first Move or Jump fixes the Key colours for both players. Move Key right, Jump Key left."
      : "Complete both a Move and a Jump, returning both Keys, before making a winning pattern.";
    renderOrdinaryHeldPieces();
    currentEl.textContent = state.winner===null ? playerName(decisionActor()) : "Game over";
    statusEl.textContent = statusText() + (state.lastReleaseMessage ? ` ${state.lastReleaseMessage}.` : "");
    state.lastReleaseMessage = "";

    const versionTitle = advancedMode() ? "Advanced · Squares & Diamonds"
      : spacedMode() ? "Standard · Spaced Squares" : "Legacy";
    el("quick-rules-title").textContent = `Lipfty · ${versionTitle}`;
    el("board-note").textContent = advancedMode()
      ? "Advanced: spaced squares or spaced 45° diamonds can win after both Keys return. No lines or tight shapes."
      : "Standard: spaced squares only (side 2–5) after both Keys return. No lines, diamonds or tight squares.";
    el("quick-win-rule").innerHTML = advancedMode()
      ? "<strong>Win:</strong> Return both earned Keys, then make a spaced square (side 2–5) or a spaced 45° diamond (radius 2). No lines, tight shapes or other patterns. Qualifying patterns are illegal before both returns."
      : spacedMode()
      ? "<strong>Win:</strong> Return both earned Keys, then make a spaced square (side 2–5). No lines, tight squares or diamonds. Qualifying patterns are illegal before both returns."
      : settings.version === "medium"
      ? "<strong>Win:</strong> Return both earned Keys, then make four in a line or a tight 2×2 square. Forming four earlier is illegal."
      : "<strong>Win:</strong> Return both earned Keys, then make four in a line. Forming four earlier is illegal.";
    blackBtn.querySelector("strong").textContent=colourName("black");
    whiteBtn.querySelector("strong").textContent=colourName("white");
    const excludeHeld = state.consequence?.type === "move-handover" ? state.consequence.heldIndex : null;
    const blackCount = activeReserveIndices("black",excludeHeld).length;
    const whiteCount = activeReserveIndices("white",excludeHeld).length;
    blackBtn.querySelector("small").textContent=`${blackCount} available`;
    whiteBtn.querySelector("small").textContent=`${whiteCount} available`;
    blackBtn.disabled = !state.choosingColour || isComputer(state.colourChooser) || !availableChoiceColours().includes("black") || !!state.pendingSwap;
    whiteBtn.disabled = !state.choosingColour || isComputer(state.colourChooser) || !availableChoiceColours().includes("white") || !!state.pendingSwap;
    blackBtn.querySelector(".mini-piece").style.background=colourCss("black");
    whiteBtn.querySelector(".mini-piece").style.background=colourCss("white");

    // A fixed colour is an instruction, even though its button cannot be clicked.
    const activeColour = state.winner === null && !state.pendingSwap && !state.choosingColour
      ? (state.redeployPiece?.colour || state.assignedColour) : null;
    el("reserve-heading").textContent = state.winner !== null ? "Colours"
      : state.pendingSwap ? "Position decision"
      : state.choosingColour ? (!state.swapDone && state.heldCorners.every(piece=>piece===null) ? "Choose first colour" : "Choose a colour")
      : state.consequence?.type === "two-held-choice" ? (currentBoardActions().includes("Move") ? "Place or Move" : "Must Place")
      : state.consequence?.type?.startsWith("two-held-") ? "Must Place"
      : "Colour to use";
    for (const [colour, button] of [["black", blackBtn], ["white", whiteBtn]]) {
      const required = activeColour === colour;
      button.classList.toggle("reserve-button--required", required);
      button.classList.toggle("reserve-button--opening-available",
        state.phase === "opening" && state.winner === null && state.openingRemaining[colour] > 0);
      button.setAttribute("aria-label", `${colourName(colour)}${required ? ": colour to use" : ""}`);
      button.querySelector(".mini-piece").classList.toggle("piece--special",
        state.finalFourPhase || state.phase === "opening" || (required && !!state.redeployPiece?.special) ||
        (required && state.selectedReserveIndex !== null && CORNERS.includes(state.selectedReserveIndex)));
      if (required) {
        const actions=currentBoardActions();
        button.querySelector("small").textContent = state.phase === "opening" ? "Place opening piece"
          : state.consequence?.type === "two-held-choice" ? (actions.includes("Move") ? "Place or Move" : "Must Place")
          : state.consequence?.type?.startsWith("two-held-") ? "Must Place"
          : state.redeployPiece ? "Place jumped piece"
          : actions.length>1 ? actions.join(" / ") : actions.length===1 ? actions[0]+" piece" : "Colour to use";
      }
    }

    reserveInfoEl.textContent = state.pendingSwap
      ? spacedMode()
        ? "Accept the first placement or Take position. Each player retains one Key of each colour; the first Move/Jump assigns their Key roles."
        : "Accept the first placement or Take position. Both players retain their Red Jump and Blue Move Keys."
      : state.phase === "opening"
      ? "Two same-colour pieces at each outside corner. The chosen top piece flashes; dots mark where it can be placed."
      : state.winner === null && state.consequence?.type === "two-held-choice"
      ? currentBoardActions().includes("Move")
        ? "Both players hold a piece. You may Place or Move (not Jump). The next piece chooser depends on your decision."
        : "Both players hold a piece, but no legal Move is available. You must Place."
      : state.winner === null && state.consequence?.type?.startsWith("two-held-")
      ? "Must Place the highlighted held piece. See both players' held pieces below."
      : state.redeployPiece ? `Place the jumped ${colourName(state.redeployPiece.colour)} piece on a dotted square.`
      : spacedMode()
        ? "First Move/Jump sets both Key colours. Both Keys must return to win. Normal Moves are reserve-neutral; Jumps retain the two-held exchange."
        : "Complete a Move AND a Jump before you can win. Each earned Key returns immediately; compulsory placements remain required. The top message shows the currently legal actions.";

    if(settings.finalFour)el("quick-win-rule").innerHTML+=" <strong>Final Four:</strong> If both qualify and reserves run out, place the four Keys. Opponent chooses; compact patterns count on turns 3–4.";
    if(state.finalFourPhase){
      const stage=Math.min(4,finalFourTurn(state));
      el("board-note").textContent=`Final Four ${stage}/4 · Place only · ${stage<3?"Spaced patterns only":advancedMode()?"Spaced and compact squares/diamonds":"Spaced and tight squares"}`;
      el("reserve-heading").textContent=state.winner!==null?"Final Four":state.choosingColour?"Choose opponent’s Key":"Must Place Key";
      reserveInfoEl.textContent="Only the recipient’s own remaining Keys are available. Alternate placements; the opponent chooses the colour. Only a newly completed pattern wins.";
      el("qualification-help").textContent="Both players qualified. Corner Keys are now playable; their qualification remains unlocked.";
    }
    swapBox.hidden = !state.pendingSwap || isComputer(state.pendingSwap?.decider);
    // The obsolete v19 piece-order chooser is retained in hidden markup for
    // compatibility with existing layout tests, but never shown in v20.
    jumpChoiceBox.hidden = true;
    undoBtn.disabled = !canUndo();
    redoBtn.disabled = !canRedo();
    renderBoard();
  }

  function gameIsInProgress(){
    // The starting board is empty and both players hold two specials before any turn.
    return !!state && state.winner === null && (
      state.swapDone || state.completedRequirements.some(f=>f.move||f.jump) ||
      ordinaryReserveIndices().length < 24 || state.consequence !== null);
  }

  function startGame() {
    if(replayClock)return;
    clearOpeningDecisionNotice();
    clearTimeout(timer); resultRecorded=false; recordedResult=null; nextPieceId=1; history=[]; redoHistory=[]; resetGameRecording(); state=freshState();
    applyColours(); initialiseClock(); gameCheckpoints.push(recordSnapshot()); render(); processFlow();
  }

  function playTone(kind="move") {
    if (!settings.sound || !("AudioContext" in window || "webkitAudioContext" in window)) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      const ctx = new Ctx(), osc = ctx.createOscillator(), gain = ctx.createGain();
      const frequencies = { select: 320, place: 380, move: 440, jump: 520, win: 660 };
      const duration = kind === "win" ? .22 : kind === "jump" ? .14 : .08;
      osc.frequency.value = frequencies[kind] || frequencies.select;
      gain.gain.setValueAtTime(.025, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(.001, ctx.currentTime + duration);
      osc.connect(gain); gain.connect(ctx.destination); osc.start(); osc.stop(ctx.currentTime + duration);
      osc.addEventListener("ended", () => ctx.close());
    } catch (_) {}
  }

  function clockEnabled(){ return Number(settings.clockMinutes) > 0; }
  function decisionActor(){ if (!state || state.winner!==null) return null; if(state.pendingSwap) return state.pendingSwap.decider; return state.choosingColour ? state.colourChooser : state.currentPlayer; }
  function formatClock(ms){ const total=Math.max(0,Math.ceil(ms/1000)); return `${Math.floor(total/60)}:${String(total%60).padStart(2,"0")}`; }
  function stopClock(){ if(clockInterval) clearInterval(clockInterval); clockInterval=null; clockActivePlayer=null; clockLastTick=null; renderClocks(); }
  function settleClock(now=Date.now()){
    if(!clockEnabled() || clockActivePlayer===null || clockLastTick===null || state?.winner!==null) return null;
    const elapsed=Math.max(0,now-clockLastTick); clockRemainingMs[clockActivePlayer]=Math.max(0,clockRemainingMs[clockActivePlayer]-elapsed); clockLastTick=now;
    return clockRemainingMs[clockActivePlayer] <= 0 ? clockActivePlayer : null;
  }
  function initialiseClock(){ if(clockInterval) clearInterval(clockInterval); const initial=clockEnabled()?Number(settings.clockMinutes)*60000:0; clockRemainingMs=[initial,initial]; clockActivePlayer=null; clockLastTick=null; renderClocks(); }
  function restoreClock(snap){ if(clockInterval) clearInterval(clockInterval); clockInterval=null; const initial=clockEnabled()?Number(settings.clockMinutes)*60000:0; clockRemainingMs=snap?.remainingMs?[...snap.remainingMs]:[initial,initial]; clockActivePlayer=Number.isInteger(snap?.activePlayer)?snap.activePlayer:null; clockLastTick=clockActivePlayer===null?null:Date.now(); }
  function finishTimeLoss(expired){
    if(!state || state.winner!==null) return;
    redoHistory=[];
    settleEarnedCornerOnGameEnd();
    clockRemainingMs[expired]=0;
    const remaining=other(expired);
    state.winner=state.qualified[remaining]?remaining:"draw";
    state.winType=state.winner==="draw"?"time-unqualified":"time";
    state.choosingColour=false;
    if(clockInterval) clearInterval(clockInterval); clockInterval=null; clockActivePlayer=null; clockLastTick=null;
    maybeRecordResult(); playTone("win"); render(); maybeOfferUpdate();
  }
  function syncClock(){
    if(!clockEnabled()){ if(clockInterval) clearInterval(clockInterval); clockInterval=null; clockActivePlayer=null; clockLastTick=null; renderClocks(); return; }
    const now=Date.now(), expired=settleClock(now); if(expired!==null){finishTimeLoss(expired);return;}
    const next=decisionActor(); if(next!==clockActivePlayer){ if(clockActivePlayer!==null) clockRemainingMs[clockActivePlayer]+=Math.max(0,Number(settings.clockIncrement)||0)*1000; clockActivePlayer=next; }
    clockLastTick=clockActivePlayer===null?null:now;
    if(!clockInterval && clockActivePlayer!==null) clockInterval=setInterval(()=>{const e=settleClock(); if(e!==null) finishTimeLoss(e); else renderClocks();},250);
    renderClocks();
  }
  function renderClocks(){
    const panel=el("chess-clocks"), row=document.querySelector(".turn-status-row"); if(!panel) return; const enabled=clockEnabled(); panel.hidden=!enabled; row?.classList.toggle("chess-clock-enabled",enabled); if(!enabled) return;
    for(let p=0;p<2;p++){ el(`clock-player-${p}-name`).textContent=playerName(p); el(`clock-player-${p}`).textContent=formatClock(clockRemainingMs[p]); const card=panel.querySelector(`[data-clock-player="${p}"]`); card?.classList.toggle("chess-clock-card--active",clockActivePlayer===p&&state?.winner===null); card?.classList.toggle("chess-clock-card--expired",clockRemainingMs[p]<=0); }
  }

  const STATS_KEY="lipfty14-stats";
  function emptyStats(){return{computer:{played:0,won:0,lost:0,drawn:0},two:{played:0,p1:0,p2:0,drawn:0}};}
  function loadStats(){try{const x=JSON.parse(localStorage.getItem(STATS_KEY)||"null"),b=emptyStats();return x?{computer:{...b.computer,...x.computer},two:{...b.two,...x.two}}:b;}catch(_){return emptyStats();}}
  function maybeRecordResult(){
    if(resultRecorded||state?.winner===null)return; resultRecorded=true;
    addGameLength(exportGameData());
    const stats=loadStats();
    const group=settings.mode==="computer"?"computer":"two";
    const outcome=state.winner==="draw"?"drawn":group==="computer"?(state.winner===0?"won":"lost"):(state.winner===0?"p1":"p2");
    stats[group].played++; stats[group][outcome]++;
    try{localStorage.setItem(STATS_KEY,JSON.stringify(stats)); recordedResult={group,outcome};}catch(_){}
  }
  function rollbackResult(){
    removeCurrentGameLength();
    if(recordedResult){
      const stats=loadStats(),{group,outcome}=recordedResult;
      stats[group].played=Math.max(0,stats[group].played-1);
      stats[group][outcome]=Math.max(0,stats[group][outcome]-1);
      try{localStorage.setItem(STATS_KEY,JSON.stringify(stats));}catch(_){}
    }
    recordedResult=null; resultRecorded=false;
  }
  function renderStatistics(){const stats=loadStats(),box=el("statistics-content"),tile=(v,l)=>`<span><strong>${v}</strong><small>${l}</small></span>`;box.innerHTML=`<h3>Against the computer</h3><div class="statistics-summary">${tile(stats.computer.played,"Played")}${tile(stats.computer.won,"You won")}${tile(stats.computer.lost,"Computer won")}${tile(stats.computer.drawn,"Draws")}</div><h3>Two players</h3><div class="statistics-summary">${tile(stats.two.played,"Played")}${tile(stats.two.p1,"Player 1 won")}${tile(stats.two.p2,"Player 2 won")}${tile(stats.two.drawn,"Draws")}</div>`;}

  function jumpToEndTest(){
    if(replayClock)return;
    clearOpeningDecisionNotice();
    clearTimeout(timer); resultRecorded=false; recordedResult=null; nextPieceId=1; history=[]; redoHistory=[]; resetGameRecording(); state=freshState();
    state.phase="main"; state.openingPlaced=4; state.openingRemaining={black:0,white:0}; state.swapDone=true;
    state.board=Array(36).fill(null);
    const fallback=[[1,"black"],[2,"white"],[3,"white"],[4,"black"],[8,"black"],[11,"white"],[12,"black"],[14,"white"],[15,"black"],[16,"black"],[17,"white"],[19,"black"],[20,"black"],[21,"white"],[22,"white"],[23,"black"],[24,"white"],[25,"white"],[26,"white"],[27,"black"],[29,"white"],[31,"black"],[33,"black"],[34,"white"]];
    fallback.slice(2).forEach(([i,c])=>state.board[i]={id:nextPieceId++,colour:c,pinned:false,special:false,anchor:false});
    state.reserve.active.fill(null); state.reserve.active[1]="black"; state.reserve.active[2]="white";
    state.currentPlayer=0; state.colourChooser=0; state.choosingColour=true; state.assignedColour=null; state.selectedReserveIndex=null;
    initialiseClock(); render(); processFlow();
  }

  // A complete, independent recording of the surviving game branch.
  // Undo remains limited to its existing 60 decisions; recording is not.
  let gameCheckpoints = [], gameSerial = 0, gameId = "", gameBranch = null;
  let replayData = null, replayFrames = [], replayIndex = 0, replayClock = null;
  const GAME_LENGTH_KEY = "lipfty21-game-lengths";
  function resetGameRecording() {
    gameCheckpoints = [];
    gameBranch = null;
    gameId = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${++gameSerial}`;
  }
  function recordSnapshot() {
    return {state:cloneState(state),clock:{remainingMs:[...clockRemainingMs],activePlayer:clockActivePlayer}};
  }
  function exportGameData() {
    return {format:"Lipfty-game",schemaVersion:1,version:APP_CODE_VERSION,gameId,
      settings:{...settings},state:cloneState(state),checkpoints:gameCheckpoints,
      ...(gameBranch?{branch:{...gameBranch}}:{}),
      clock:replayClock?{remainingMs:[...replayClock.remainingMs],activePlayer:replayClock.activePlayer}:{remainingMs:[...clockRemainingMs],activePlayer:clockActivePlayer}};
  }
  function encodeGame(data) {
    return JSON.stringify(data,(_key,value)=>value instanceof Set?[...value]:value instanceof Map?[...value.entries()]:value);
  }
  function totalTurns(s) { return s.turnCounts[0]+s.turnCounts[1]; }
  function replayCoord(i) { return "ABCDEF"[i%6]+(Math.floor(i/6)+1); }
  function replayName(data,p) {
    return p===1&&data.settings.mode==="computer"?"Computer":data.settings[p===0?"player1":"player2"]||(p===0?"Player":"Player 2");
  }
  function replayColour(data,c) { return COLOURS[data.settings[c==="black"?"colour1":"colour2"]][0]; }
  function replayCss(data,c) { return COLOURS[data.settings[c==="black"?"colour1":"colour2"]][1]; }
  function requireGame(condition,reason) { if(!condition) throw Error("Invalid game: "+reason); }
  function validateRecording(raw) {
    requireGame(raw&&typeof raw==="object","missing data");
    requireGame(raw.format===undefined&&raw.version==="21.0.2" || raw.format==="Lipfty-game"&&raw.schemaVersion===1,"unsupported recording format");
    const cfg=raw.settings;
    requireGame(cfg&&["spaced","advanced"].includes(cfg.version)&&["computer","two"].includes(cfg.mode),"unsupported game settings");
    requireGame(Object.hasOwn(COLOURS,cfg.colour1)&&Object.hasOwn(COLOURS,cfg.colour2)&&cfg.colour1!==cfg.colour2,"invalid colours");
    for(const field of ["player1","player2"]) requireGame(cfg[field]===undefined||typeof cfg[field]==="string"&&cfg[field].length<=200,"invalid player name");
    requireGame(Array.isArray(raw.checkpoints)&&raw.checkpoints.length<=20000,"invalid checkpoints");
    const isColour=c=>c==="black"||c==="white";
    const all=[...raw.checkpoints.map(x=>x?.state),raw.state];
    for(const s of all){
      requireGame(s&&Array.isArray(s.board)&&s.board.length===36,"invalid board");
      const ids=new Set();
      for(const piece of s.board) if(piece!==null){
        requireGame(piece&&typeof piece==="object"&&Number.isSafeInteger(piece.id)&&!ids.has(piece.id)&&isColour(piece.colour),"invalid playing piece");
        ids.add(piece.id);
      }
      requireGame(s.reserve&&["active","locked"].every(k=>Array.isArray(s.reserve[k])&&s.reserve[k].length===64&&s.reserve[k].every(c=>c===null||isColour(c))),"invalid reserve");
      requireGame(Array.isArray(s.turnCounts)&&s.turnCounts.length===2&&s.turnCounts.every(n=>Number.isSafeInteger(n)&&n>=0),"invalid turn counts");
      requireGame([0,1].includes(s.currentPlayer)&&[0,1].includes(s.colourChooser),"invalid player");
      requireGame([null,0,1,"draw"].includes(s.winner),"invalid result");
      requireGame(Array.isArray(s.winningCells)&&s.winningCells.every(i=>Number.isInteger(i)&&i>=0&&i<36),"invalid winning cells");
      requireGame(Array.isArray(s.completedRequirements)&&s.completedRequirements.length===2&&s.completedRequirements.every(x=>x&&["move","jump"].every(k=>typeof x[k]==="boolean")),"invalid Key requirements");
      requireGame(Array.isArray(s.heldRequirements)&&s.heldRequirements.length===2&&s.heldRequirements.every(x=>x&&["move","jump"].every(k=>x[k]===null||x[k]&&isColour(x[k].colour))),"invalid held Keys");
      requireGame(s.sharedQualificationColours===null||s.sharedQualificationColours&&isColour(s.sharedQualificationColours.move)&&isColour(s.sharedQualificationColours.jump)&&s.sharedQualificationColours.move!==s.sharedQualificationColours.jump,"invalid Key colours");
    }
    requireGame(totalTurns(all[0])===0,"recording does not include the start of the game");
    for(let i=1;i<all.length;i++){
      const a=all[i-1],b=all[i],delta=b.turnCounts.map((n,p)=>n-a.turnCounts[p]);
      requireGame(delta.every(n=>n===0||n===1)&&delta[0]+delta[1]<=1,"missing or inconsistent playing turns");
      if(delta[0]+delta[1]) requireGame(!!describeAction(a,b),"invalid action transition");
      else requireGame(a.board.every((p,j)=>p?.id===b.board[j]?.id&&p?.colour===b.board[j]?.colour),"board changed without a playing turn");
    }
    return raw;
  }
  function describeAction(a,b){
    const actor=b.turnCounts.findIndex((n,p)=>n>a.turnCounts[p]);
    if(actor<0)return null;
    const before=new Map(),after=new Map();
    a.board.forEach((p,i)=>{if(p)before.set(p.id,{i,p});});
    b.board.forEach((p,i)=>{if(p)after.set(p.id,{i,p});});
    const added=[...after].filter(([id])=>!before.has(id)).map(([,v])=>v);
    const removed=[...before].filter(([id])=>!after.has(id)).map(([,v])=>v);
    const moved=[...after].filter(([id,v])=>before.has(id)&&before.get(id).i!==v.i).map(([id,v])=>({from:before.get(id).i,to:v.i,colour:v.p.colour}));
    const stable=[...after].every(([id,v])=>!before.has(id)||before.get(id).p.colour===v.p.colour);
    if(!stable)return null;
    const common={actor,turn:totalTurns(b),playerTurn:b.turnCounts[actor],phase:a.consequence?.type||null};
    if(added.length===1&&!removed.length&&!moved.length)return {...common,type:"Place",to:added[0].i,colour:added[0].p.colour};
    if(!added.length&&moved.length===1&&removed.length<=1)return {...common,type:removed.length?"Jump":"Move",...moved[0],over:removed[0]?.i};
    return null;
  }
  function makeReplayFrames(data){
    const list=[...data.checkpoints.map(x=>x.state),data.state];
    const frames=[{state:list[0],action:null,events:[],snapshotIndex:0}];
    for(let i=1;i<list.length;i++){
      const a=list[i-1],b=list[i],action=describeAction(a,b);
      if(action)frames.push({state:b,action,events:[]});
      const f=frames[frames.length-1]; f.state=b; f.snapshotIndex=i;
      for(let p=0;p<2;p++)for(const kind of ["move","jump"]){
        if(!a.completedRequirements[p][kind]&&b.completedRequirements[p][kind])f.events.push(`${replayName(data,p)} earns ${kind} Key`);
        if(a.heldRequirements[p][kind]&&!b.heldRequirements[p][kind])f.events.push(`${replayName(data,p)} returns ${kind} Key`);
      }
      if(!a.finalFourPhase&&b.finalFourPhase)f.events.push("Final Four begins");
      if(a.finalFourPhase&&action)f.events.push("Final Four Key "+finalFourTurn(a)+"/4");
      if(!a.sharedQualificationColours&&b.sharedQualificationColours)f.events.push(`${replayColour(data,b.sharedQualificationColours.move)} Move / ${replayColour(data,b.sharedQualificationColours.jump)} Jump`);
    }
    return frames;
  }
  function actionLabel(data,a){
    if(!a)return "Starting position";
    return `${a.turn}. ${replayName(data,a.actor)} · ${replayColour(data,a.colour)} ${a.type} ${a.from===undefined?"":replayCoord(a.from)+" → "}${replayCoord(a.to)}${a.over===undefined?"":" over "+replayCoord(a.over)}${a.phase?" (exchange)":""}`;
  }
  function placementThreats(data,s,colour){
    const patterns=s.finalFourPhase?finalFourPatterns(data.settings.version,Math.min(4,finalFourTurn(s))).map(p=>p.cells):data.settings.version==="advanced"?[...SPACED_SQUARES,...SPACED_DIAMONDS]:SPACED_SQUARES;
    return [...new Set(patterns.filter(p=>p.filter(i=>s.board[i]?.colour===colour).length===3&&p.filter(i=>!s.board[i]).length===1).map(p=>p.find(i=>!s.board[i])))].sort((a,b)=>a-b);
  }
  function gameLengthEntries(){
    try{const rows=JSON.parse(localStorage.getItem(GAME_LENGTH_KEY)||"[]");return Array.isArray(rows)?rows.filter(r=>r&&typeof r.id==="string"&&["spaced","advanced"].includes(r.version)&&Number.isSafeInteger(r.turns)&&r.turns>=0):[];}catch(_){return [];}
  }
  function saveGameLengths(rows){try{localStorage.setItem(GAME_LENGTH_KEY,JSON.stringify(rows));return true;}catch(_){return false;}}
  function recordingId(data){
    if(typeof data.gameId==="string"&&data.gameId.length<=100&&data.gameId)return data.gameId;
    // Legacy DevTools export has no ID. Stable local fingerprint for de-duplication.
    const str=JSON.stringify([data.settings.version,data.checkpoints[0]?.state.reserve.active,data.state.turnCounts,data.state.board,data.state.winner,data.checkpoints.map(x=>x.state.board)]);
    let h=2166136261;for(let i=0;i<str.length;i++)h=Math.imul(h^str.charCodeAt(i),16777619);
    return "legacy-"+(h>>>0).toString(16);
  }
  function addGameLength(data){
    if(data.state.winner===null)return true;
    const rows=gameLengthEntries(),id=recordingId(data);
    if(rows.some(r=>r.id===id))return true;
    rows.push({id,version:data.settings.version,turns:totalTurns(data.state),mode:data.settings.mode,level:data.settings.level});
    return saveGameLengths(rows);
  }
  function removeCurrentGameLength(){if(gameId)saveGameLengths(gameLengthEntries().filter(r=>r.id!==gameId));}
  function renderGameLengths(){
    const rows=gameLengthEntries();
    el("game-lengths").textContent=["spaced","advanced"].map(v=>{
      const group=rows.filter(r=>r.version===v),n=group.length;
      return `${v==="spaced"?"Standard":"Advanced"}: ${n} completed ${n===1?"game":"games"}${n?" · avg "+(group.reduce((sum,r)=>sum+r.turns,0)/n).toFixed(1)+" turns · range "+Math.min(...group.map(r=>r.turns))+"–"+Math.max(...group.map(r=>r.turns)):""}`;
    }).join("\n");
  }
  function showReplay(data){
    replayData=validateRecording(data);replayFrames=makeReplayFrames(data);replayIndex=replayFrames.length-1;
    el("replay-final-four").checked=data.settings.finalFour===true||settings.finalFour===true;
    el("replay-slider").max=String(replayIndex);
    const counts=[{Place:0,Move:0,Jump:0},{Place:0,Move:0,Jump:0}];
    for(const {action:a} of replayFrames)if(a)counts[a.actor][a.type]++;
    el("replay-summary").textContent=`v${data.version} · ${data.settings.version==="advanced"?"Advanced":"Standard"} · ${totalTurns(data.state)} turns · ${data.state.winner===null?"In progress":data.state.winner==="draw"?"Draw":replayName(data,data.state.winner)+" wins"}`;
    el("replay-counts").textContent=counts.map((c,p)=>`${replayName(data,p)}: ${data.state.turnCounts[p]} turns (${c.Place} Place, ${c.Move} Move, ${c.Jump} Jump)`).join("\n");
    if(data.settings.finalFour)el("replay-summary").textContent+=" · Staged Final Four";
    if(Number.isSafeInteger(data.branch?.turn)&&data.branch.turn>=0&&data.branch.turn<=totalTurns(data.state))el("replay-summary").textContent+=" · Continued from turn "+data.branch.turn;
    const list=el("replay-log");list.replaceChildren();
    for(let i=0;i<replayFrames.length;i++){
      const f=replayFrames[i],btn=document.createElement("button");btn.type="button";btn.className="replay-log-row";btn.textContent=actionLabel(data,f.action)+(f.events.length?" · "+f.events.join("; "):"");
      btn.addEventListener("click",()=>seekReplay(i));
      // Keyboard/accessibility focus on a move is itself a replay selection.
      btn.addEventListener("focus",()=>{if(replayIndex!==i)seekReplay(i);});
      list.appendChild(btn);
    }
    renderReplayFrame();renderGameLengths();
  }
  function seekReplay(index,focusRow=false){
    if(!replayFrames.length||!Number.isFinite(index))return;
    replayIndex=Math.max(0,Math.min(replayFrames.length-1,Math.trunc(index)));
    renderReplayFrame();
    if(focusRow)el("replay-log").children[replayIndex]?.focus?.({preventScroll:true});
  }
  function handleReplayKey(event){
    if(!replayFrames.length||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return;
    const target=event.target;
    // Leave the file picker and any editable controls to the browser.
    if(target?.isContentEditable||["TEXTAREA","SELECT"].includes(target?.tagName)||
      (target?.tagName==="INPUT"&&target.type!=="range"))return;
    const delta=event.key==="ArrowUp"||event.key==="ArrowLeft"?-1:
      event.key==="ArrowDown"||event.key==="ArrowRight"?1:0;
    if(!delta)return;
    event.preventDefault();
    seekReplay(replayIndex+delta,target?.type!=="range");
  }
  function renderReplayFrame(){
    const f=replayFrames[replayIndex],s=f.state,data=replayData,board=boardEl;
    document.documentElement.style.setProperty("--piece-black",replayCss(data,"black"));
    document.documentElement.style.setProperty("--piece-white",replayCss(data,"white"));
    board.replaceChildren();
    for(let i=0;i<64;i++){
      const r=Math.floor(i/8),c=i%8,inner=r>0&&r<7&&c>0&&c<7,j=(r-1)*6+c-1;
      const cell=document.createElement("div");
      cell.className="cell "+((r+c)%2?"dark":"light")+(inner?" play-cell":" reserve-cell");
      if(inner&&s.winningCells.includes(j))cell.className+=" winner replay-win";
      if(inner&&f.action?.to===j)cell.className+=" replay-landing";
      if(inner&&f.action?.from===j)cell.className+=" replay-source";
      if(inner&&f.action?.over===j)cell.className+=" replay-jumped";
      const piece=inner?s.board[j]:null;
      const colour=inner?piece?.colour:s.reserve.locked[i]||s.reserve.active[i];
      if(colour)cell.appendChild(renderPiece(colour,CORNERS.includes(i)||!!piece?.special));
      if(CORNERS.includes(i)){
        cell.className+=" key-corner";
        const label=document.createElement("span");label.className="key-corner-label";label.textContent=i===0||i===63?"Move":"Jump";cell.appendChild(label);
      }else if(!inner&&!colour)cell.className+=" empty-reserve";
      cell.title=inner?replayCoord(j)+(f.action?.from===j?" · source":f.action?.over===j?" · jumped":f.action?.to===j?" · destination":""):"Reserve";
      cell.setAttribute("role","gridcell");cell.setAttribute("aria-label",cell.title+(colour?" · "+replayColour(data,colour):" · empty"));
      board.appendChild(cell);
    }
    renderReplayPanels(data,s,f);
    el("replay-slider").value=String(replayIndex);
    el("replay-first").disabled=el("replay-prev").disabled=replayIndex===0;
    el("replay-last").disabled=el("replay-next").disabled=replayIndex===replayFrames.length-1;
    const resumeDraw=el("replay-final-four").checked&&eligibleReplayDraw(f);
    el("replay-final-four").disabled=!!s.finalFourPhase;
    el("replay-play-from").disabled=s.winner!==null&&!resumeDraw;
    el("replay-play-from").textContent=resumeDraw?"Continue Final Four":"Play from here";
    el("replay-play-from").title=s.winner!==null&&!resumeDraw?"Select an earlier, unfinished turn":"Continue as a new game from this position";
    el("replay-position").textContent=`Turn ${totalTurns(s)} of ${totalTurns(data.state)}`;
    el("replay-threats").textContent=["black","white"].map(c=>`${replayColour(data,c)}: ${placementThreats(data,s,c).map(replayCoord).join(", ")||"none"}`).join(" · ");
    const list=el("replay-log");Array.from(list.children).forEach((btn,i)=>{
      const active=i===replayIndex;btn.classList.toggle("replay-log-active",active);
      btn.setAttribute("aria-current",active?"step":"false");btn.tabIndex=active?0:-1;
    });
    scrollReplayRow();
  }
  function renderReplayPanels(data,s,f){
    const name=p=>replayName(data,p),colour=c=>replayColour(data,c);
    el("turn-label").textContent="Replay";
    currentEl.textContent=s.winner===null?(f.action?name(f.action.actor):"Starting position"):s.winner==="draw"?"Draw":name(s.winner)+" wins";
    statusEl.textContent=actionLabel(data,f.action)+(f.events.length?" · "+f.events.join("; "):"");
    el("board-note").textContent=`${data.settings.version==="advanced"?"Advanced":"Standard"} · Read-only replay · Green: destination · Dashed: source · Amber: jumped piece`;
    if(s.finalFourPhase)el("board-note").textContent+=` · Final Four ${Math.min(4,finalFourTurn(s))}/4`;
    el("reserve-heading").textContent=s.finalFourPhase?"Key colours":"Reserve colours";
    reserveInfoEl.textContent="Recorded position. Play from here to try a different tactic, or Exit Replay to return to your live game.";
    for(const [c,button] of [["black",blackBtn],["white",whiteBtn]]){
      button.disabled=true;button.classList.toggle("reserve-button--required",s.winner===null&&!s.choosingColour&&s.assignedColour===c);
      button.classList.remove("reserve-button--opening-available");
      button.querySelector("strong").textContent=colour(c);
      button.querySelector("small").textContent=(s.finalFourPhase?finalFourCorners(s,s.currentPlayer).filter(i=>s.reserve.locked[i]===c).length:s.reserve.active.filter((value,i)=>value===c&&!CORNERS.includes(i)).length)+" available";
      button.querySelector(".mini-piece").style.background=replayCss(data,c);
      button.querySelector(".mini-piece").classList.toggle("piece--special",!!s.finalFourPhase);
      button.setAttribute("aria-label",colour(c)+" recorded reserve");
    }
    const mapping=s.sharedQualificationColours,ordinary=ordinaryPiecesHeld(s);
    el("qualification-help").textContent=mapping?`${colour(mapping.move)} Move · ${colour(mapping.jump)} Jump`:"First Move/Jump will set both Key colours";
    for(let p=0;p<2;p++){
      el("qualification-name-"+p).textContent=`${name(p)} (${s.turnCounts[p]})`;
      const flags=s.completedRequirements[p],held=s.heldRequirements[p],statuses=[];
      for(const kind of ["move","jump"]){
        const c=held[kind]?.colour||mapping?.[kind]||(kind==="move"?"white":"black");
        const token=el("qualification-"+kind+"-piece-"+p),returned=flags[kind]&&!held[kind];
        token.className="piece piece--special qualification-token piece--"+c+(flags[kind]?" qualification-token--returned":"")+(returned?" qualification-token--corner-returned":"");
        token.style.backgroundColor=replayCss(data,c);
        const label=`${colour(c)} ${kind==="move"?"Move":"Jump"} Key ${returned?"✓":flags[kind]?"earned (historical return pending)":"needed"}`;
        token.title=label;statuses.push(label);
      }
      el("qualification-status-"+p).textContent=mapping?statuses.join(" · ")+(flags.move&&flags.jump&&!held.move&&!held.jump?" — Unlocked":""):"First Move/Jump will set both Key colours";
      const c=ordinary[p],token=el("held-piece-token-"+p);
      token.className="piece held-pieces__token"+(c?" piece--"+c:" held-pieces__token--empty");
      token.style.backgroundColor=c?replayCss(data,c):"";
      el("held-piece-name-"+p).textContent=name(p);el("held-piece-status-"+p).textContent=c?colour(c)+" held":"None";
      token.title=c?colour(c)+" ordinary piece held":"No ordinary piece held";
    }
  }
  function scrollReplayRow(){
    // Scroll only the move list, never the review board or the whole page.
    const list=el("replay-log"),active=list.children[replayIndex],outer=list.getBoundingClientRect?.(),row=active?.getBoundingClientRect?.();
    if(outer&&row&&list.clientHeight>0){
      if(row.top<outer.top)list.scrollTop-=outer.top-row.top;
      else if(row.bottom>outer.bottom)list.scrollTop+=row.bottom-outer.bottom;
    }
  }
  function setReplayMode(active){
    document.documentElement.classList.toggle("replay-mode",active);
    el("live-rules").hidden=active;el("game-review-panel").hidden=!active;
    el("new-game").hidden=active;undoBtn.hidden=active;redoBtn.hidden=active;
    el("close-game-review").hidden=!active;el("replay-controls").hidden=!active;
    el("settings-button").disabled=active;
    el("game-review-button").textContent=active?"Exit Replay":"Games";
    el("game-review-button").setAttribute("aria-label",active?"Exit Replay and return to live game":"Review, import or export games");
    if(active){swapBox.hidden=true;jumpChoiceBox.hidden=true;el("chess-clocks").hidden=true;
      document.querySelector(".turn-status-row")?.classList.remove("chess-clock-enabled");}
  }
  function openGameReview(){
    if(replayClock){closeGameReview();return;}
    const expired=settleClock();if(expired!==null)finishTimeLoss(expired);
    replayClock={remainingMs:[...clockRemainingMs],activePlayer:clockActivePlayer};
    clearTimeout(timer);stopClock();
    el("replay-message").textContent="";
    setReplayMode(true);
    try{showReplay(JSON.parse(encodeGame(exportGameData())));}catch(e){
      closeGameReview();statusEl.textContent="Unable to review the current game: "+e.message;return;
    }
    scrollReplayRow();
  }
  function closeGameReview(){
    if(!replayClock)return;
    restoreClock(replayClock);replayClock=null;
    setReplayMode(false);el("turn-label").textContent="Current turn";
    render();renderClocks();processFlow();
  }
  // Branch from the exact displayed decision, not merely its board layout.
  // Keep the prefix (including colour choices and compulsory exchanges) so the
  // new recording still replays from turn zero, without sharing mutable objects.
  function eligibleReplayDraw(frame){
    return !!frame?.action&&frame.state.winner==="draw"&&!frame.state.winType&&eligibleFinalFour(frame.state);
  }
  function prepareReplayBranch(data,frame,enableFinalFour=data.settings.finalFour===true){
    const resumeDraw=enableFinalFour&&eligibleReplayDraw(frame);
    requireGame(frame&&(frame.state.winner===null||resumeDraw),"select an unfinished turn");
    const i=frame.snapshotIndex;
    const raw=JSON.parse(encodeGame({state:frame.state,checkpoints:data.checkpoints.slice(0,i),
      clock:i<data.checkpoints.length?data.checkpoints[i].clock:data.clock}));
    const cfg=defaultSettings();
    for(const k of Object.keys(cfg))if(data.settings[k]!==undefined&&typeof data.settings[k]===typeof cfg[k])cfg[k]=data.settings[k];
    if(!["beginner","standard","expert"].includes(cfg.level))cfg.level="standard";
    for(const k of ["clockMinutes","clockIncrement"])if(!Number.isFinite(cfg[k])||cfg[k]<0)cfg[k]=0;
    if(![0,1,2,3].includes(cfg.computerDelay))cfg.computerDelay=2;
    const s=raw.state;
    requireGame(s.phase==="main"&&typeof s.choosingColour==="boolean"&&typeof s.swapDone==="boolean","missing playable decision");
    requireGame([null,"black","white"].includes(s.assignedColour)&&
      (s.selectedReserveIndex===null||Number.isInteger(s.selectedReserveIndex)&&s.selectedReserveIndex>=0&&s.selectedReserveIndex<64),"invalid handed piece");
    requireGame(Array.isArray(s.qualified)&&s.qualified.length===2&&s.qualified.every(x=>typeof x==="boolean"),"missing qualification state");
    requireGame(s.consequence===null||["neutral-move-place","move-handover","two-held-choice","two-held-force-second","two-held-move-second","two-held-move-last"].includes(s.consequence?.type),"unsupported exchange");
    requireGame(s.pendingSwap===null||[0,1].includes(s.pendingSwap?.decider),"invalid opening decision");
    const clock=raw.clock;
    requireGame(!cfg.clockMinutes||clock&&Array.isArray(clock.remainingMs)&&clock.remainingMs.length===2&&clock.remainingMs.every(n=>Number.isFinite(n)&&n>=0)&&[null,0,1].includes(clock.activePlayer),"missing or invalid recorded clock");
    const checkpoints=raw.checkpoints.map(x=>({state:cloneState(x.state),clock:x.clock}));
    const selected=cloneState(s);
    // Continue historical games under the current immediate-return rule.
    settleEarnedCornerOnGameEnd(selected);
    cfg.finalFour=!!selected.finalFourPhase||enableFinalFour;
    if(resumeDraw){
      const a=frame.action;
      const next=["two-held-force-second","two-held-move-last"].includes(a.phase)?a.actor:other(a.actor);
      enterFinalFour(selected,next);
    }
    let highest=0;
    for(const x of [...checkpoints.map(c=>c.state),selected]){
      for(const piece of [...x.board,x.redeployPiece,x.consequence?.firstHeld?.piece,x.consequence?.secondHeld?.piece]){
        if(piece&&Number.isSafeInteger(piece.id))highest=Math.max(highest,piece.id);
      }
    }
    requireGame(highest<Number.MAX_SAFE_INTEGER-1,"piece ID limit");
    return {settings:cfg,state:selected,checkpoints,clock:cfg.clockMinutes?clock:null,nextId:highest+1,
      branch:{parentGameId:recordingId(data),turn:totalTurns(selected),version:data.version}};
  }
  function playFromReplay(confirmReplace=false){
    if(!replayClock||!replayFrames[replayIndex])return false;
    let branch;
    try{branch=prepareReplayBranch(replayData,replayFrames[replayIndex],el("replay-final-four").checked===true);}
    catch(e){el("replay-message").textContent="Cannot continue this recording: "+e.message;return false;}
    if(confirmReplace&&gameIsInProgress()&&!confirm("Replace the current live game with this new branch? Export the current game first if you want to keep it."))return false;
    clearOpeningDecisionNotice();clearTimeout(timer);
    resultRecorded=false;recordedResult=null;history=[];redoHistory=[];
    resetGameRecording();
    settings=branch.settings;state=branch.state;nextPieceId=branch.nextId;
    gameCheckpoints=branch.checkpoints;gameBranch=branch.branch;
    replayClock=null;setReplayMode(false);el("turn-label").textContent="Current turn";
    clearSelection();applyColours();restoreClock(branch.clock);
    gameCheckpoints.push(recordSnapshot());
    render();renderClocks();processFlow();
    return true;
  }
  function downloadRecording(){
    if(!replayData)return;
    const blob=new Blob([encodeGame(replayData)],{type:"application/json"});
    const url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;
    a.download=`Lipfty-${replayData.settings.version==="advanced"?"Advanced":"Standard"}-${totalTurns(replayData.state)}-turns-${Number.isSafeInteger(replayData.branch?.turn)?"from-"+replayData.branch.turn+"-":""}${new Date().toISOString().replace(/[:.]/g,"-")}.json`;
    document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  async function importGameRecording(file){
    if(!file||!replayClock)return;
    const session=replayClock;
    try{
      requireGame(file.size<=25*1024*1024,"file exceeds 25 MB");
      const data=validateRecording(JSON.parse((await file.text()).replace(/^\uFEFF/,"")));
      if(replayClock!==session)return;
      showReplay(data);
      el("replay-message").textContent=addGameLength(data)?"Imported. Select a turn to replay or Play from here. Your live game is unchanged.":"Imported; comparison statistics could not be saved.";
      renderGameLengths();
    }catch(e){if(replayClock===session)el("replay-message").textContent=e.message;}
  }

  blackBtn.addEventListener("click",()=>{playTone("select");chooseColour("black");});
  whiteBtn.addEventListener("click",()=>{playTone("select");chooseColour("white");});
  el("carry-on").addEventListener("click",()=>resolveSwap(false));
  el("swap-sides").addEventListener("click",()=>resolveSwap(true));
  el("choose-handed").addEventListener("click",()=>applyJumpChoice(state.consequence.heldColour));
  el("choose-jumped").addEventListener("click",()=>applyJumpChoice(state.consequence.jumpedPiece.colour));
  el("new-game").addEventListener("click",startGame);
  el("opening-decision-ok").addEventListener("click", dismissOpeningDecision);
  openingDecisionDialog.addEventListener("cancel", event => {
    event.preventDefault();
    dismissOpeningDecision();
  });
  undoBtn.addEventListener("click",undo);
  redoBtn.addEventListener("click",redo);
  el("game-review-button").addEventListener("click",openGameReview);
  el("close-game-review").addEventListener("click",closeGameReview);
  document.addEventListener("keydown",event=>{if(replayClock&&!el("help-dialog").open)handleReplayKey(event);});
  el("replay-first").addEventListener("click",()=>seekReplay(0));
  el("replay-last").addEventListener("click",()=>seekReplay(replayFrames.length-1));
  el("replay-current").addEventListener("click",()=>{try{showReplay(JSON.parse(encodeGame(exportGameData())));el("replay-message").textContent="Current game";}catch(e){el("replay-message").textContent=e.message;}});
  el("replay-download").addEventListener("click",downloadRecording);
  el("replay-final-four").addEventListener("change",renderReplayFrame);
  el("replay-play-from").addEventListener("click",()=>playFromReplay(true));
  el("replay-import").addEventListener("change",e=>{importGameRecording(e.target.files[0]);e.target.value="";});
  el("replay-prev").addEventListener("click",()=>seekReplay(replayIndex-1));
  el("replay-next").addEventListener("click",()=>seekReplay(replayIndex+1));
  el("replay-slider").addEventListener("input",e=>seekReplay(Number(e.target.value)));
  el("reset-game-lengths").addEventListener("click",()=>{if(confirm("Clear the recorded Standard and Advanced game-length comparison on this device?")){saveGameLengths([]);renderGameLengths();}});


  let versionTaps=[]; function handleVersionTap(){const now=Date.now();versionTaps=versionTaps.filter(t=>now-t<=3000);versionTaps.push(now);if(versionTaps.length>=5){versionTaps=[];jumpToEndTest();}}
  [el("app-version"),el("mobile-version")].filter(Boolean).forEach(x=>x.addEventListener("click",handleVersionTap));

  const settingsDialog=el("settings-dialog"),settingsForm=el("settings-form"),wizardSteps=[...document.querySelectorAll("[data-wizard-step]")],wizardIndicators=[...document.querySelectorAll("[data-step-indicator]")];
  const wizardBack=el("wizard-back"),wizardNext=el("wizard-next"),wizardSave=el("wizard-save"),wizardDefault=el("wizard-default"); let wizardStep=0;
  const colourOptions=["red","blue","green","yellow","purple","orange","black","white"];
  function buildColours(id,name){const box=el(id);box.replaceChildren();for(const k of colourOptions){const l=document.createElement("label");l.className="colour-choice";l.innerHTML=`<input type="radio" name="${name}" value="${k}"><span><i class="colour-swatch" style="background:${COLOURS[k][1]}"></i>${COLOURS[k][0]}</span>`;box.appendChild(l);}}
  buildColours("colour1-choices","colour1");buildColours("colour2-choices","colour2");
  function fv(n){return settingsForm.querySelector(`[name="${n}"]:checked`)?.value;} function sr(n,v){const x=settingsForm.querySelector(`[name="${n}"][value="${v}"]`);if(x)x.checked=true;}
  function syncMode(){const one=fv("gameMode")==="computer";el("difficulty-field").hidden=!one;el("computer-delay-field").hidden=!one;el("player2-label").hidden=one;el("player1-label-text").textContent=one?"Player name":"Player 1 name";el("starter-player-label").textContent=one?"Player":"Player 1";el("starter-other-label").textContent=one?"Computer":"Player 2";}
  function syncDifficulty(){const n=Number(el("difficulty-input").value),names=["","Beginner","Standard","Expert"];el("difficulty-name").textContent=`${n} · ${names[n]}`;}
  function syncClockOptions(){const enabled=Number(fv("clockMinutes")||0)>0;el("clock-increment-field").disabled=!enabled;if(!enabled)sr("clockIncrement","0");}
  function showStep(n){wizardStep=Math.max(0,Math.min(5,n));wizardSteps.forEach((x,i)=>x.hidden=i!==wizardStep);wizardIndicators.forEach((x,i)=>{x.classList.toggle("wizard-progress-step--active",i===wizardStep);x.classList.toggle("wizard-progress-step--complete",i<wizardStep);});wizardDefault.hidden=wizardStep!==0;wizardBack.hidden=wizardStep===0;wizardNext.hidden=wizardStep===5;wizardSave.hidden=false;if(wizardStep===5)summary();}
  function summary(){const one=fv("gameMode")==="computer",mins=Number(fv("clockMinutes")||0),inc=Number(fv("clockIncrement")||0),clock=mins?`${mins} min each${inc?` + ${inc}s`:""}`:"Clock off";el("setup-summary").textContent=`Lipfty · ${one?"Player vs Computer":"Two players"} · ${COLOURS[fv("colour1")][0]} / ${COLOURS[fv("colour2")][0]} · ${(fv("gameVersion")==="advanced"?"Advanced (Squares + Diamonds)":"Standard (Spaced Squares)")} · ${el("setting-final-four").checked?"Staged Final Four · ":""}${clock}${one ? ` · Computer play delay ${fv("computerDelay")||"0"}s` : ""}`;}
  function loadForm(){el("setting-final-four").checked=settings.finalFour===true;sr("gameMode",settings.mode);sr("gameVersion",settings.version);el("difficulty-input").value=settings.level==="beginner"?1:settings.level==="expert"?3:2;sr("allowUndo",settings.undo?"yes":"no");sr("colour1",settings.colour1);sr("colour2",settings.colour2);el("setting-player1").value=settings.player1||"Player";el("setting-player2").value=settings.player2||"Player 2";sr("starter",settings.starter);sr("clockMinutes",String(settings.clockMinutes||0));sr("clockIncrement",String(settings.clockIncrement||0));sr("computerDelay",String(settings.computerDelay));el("setting-sound").checked=settings.sound!==false;el("setting-animations").checked=settings.animations!==false;el("setting-language").value=settings.language||"en-GB";syncMode();syncDifficulty();syncClockOptions();showStep(0);}
  function setDefaultForm(){
    const d=defaultSettings();
    el("setting-final-four").checked=d.finalFour;
    sr("gameMode",d.mode);sr("gameVersion",d.version); el("difficulty-input").value=d.level==="beginner"?1:d.level==="expert"?3:2;
    sr("allowUndo",d.undo?"yes":"no"); sr("colour1",d.colour1); sr("colour2",d.colour2); 
    el("setting-player1").value=d.player1; el("setting-player2").value=d.player2; sr("starter",d.starter);
    sr("clockMinutes",String(d.clockMinutes)); sr("clockIncrement",String(d.clockIncrement)); sr("computerDelay",String(d.computerDelay));
    el("setting-sound").checked=d.sound; el("setting-animations").checked=d.animations; el("setting-language").value=d.language;
    syncMode(); syncDifficulty(); syncClockOptions();
  }
  function commitSettings(){const c1=fv("colour1"),c2=fv("colour2");if(!c1||!c2||c1===c2){showStep(1);statusEl.textContent="Choose two different piece colours.";return false;}const n=Number(el("difficulty-input").value);settings={...settings,mode:fv("gameMode"),level:n===1?"beginner":n===3?"expert":"standard",version:fv("gameVersion")==="advanced"?"advanced":"spaced",finalFour:el("setting-final-four").checked,starter:fv("starter")||"random",player1:el("setting-player1").value.trim()||"Player",player2:el("setting-player2").value.trim()||"Player 2",colour1:c1,colour2:c2,clockMinutes:Number(fv("clockMinutes")||0),clockIncrement:Number(fv("clockIncrement")||0),computerDelay:Number(fv("computerDelay")||0),sound:el("setting-sound").checked,animations:el("setting-animations").checked,language:el("setting-language").value,undo:fv("allowUndo")==="yes",colourDefaultsVersion:1403};saveSettings();settingsDialog.close();startGame();return true;}
  el("settings-button").addEventListener("click",()=>{loadForm();settingsDialog.showModal();});el("close-settings").addEventListener("click",()=>settingsDialog.close());wizardBack.addEventListener("click",()=>showStep(wizardStep-1));wizardNext.addEventListener("click",()=>{if(wizardStep===1&&fv("colour1")===fv("colour2")){statusEl.textContent="Choose two different piece colours.";return;}showStep(wizardStep+1);});wizardDefault.addEventListener("click",setDefaultForm);settingsForm.addEventListener("submit",e=>{e.preventDefault();commitSettings();});
  wizardIndicators.forEach((x,i)=>{x.setAttribute("role","button");x.tabIndex=0;x.addEventListener("click",()=>showStep(i));x.addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();showStep(i);}});});
  settingsForm.querySelectorAll('[name="gameMode"]').forEach(x=>x.addEventListener("change",syncMode));el("difficulty-input").addEventListener("input",syncDifficulty);settingsForm.querySelectorAll('[name="clockMinutes"]').forEach(x=>x.addEventListener("change",syncClockOptions));

  el("help-button").addEventListener("click",()=>el("help-dialog").showModal());el("close-help").addEventListener("click",()=>el("help-dialog").close());
  el("view-statistics-button").addEventListener("click",()=>{renderStatistics();el("statistics-dialog").showModal();});el("close-statistics").addEventListener("click",()=>el("statistics-dialog").close());el("reset-statistics").addEventListener("click",()=>{if(confirm("Reset all Lipfty statistics on this device?")){localStorage.removeItem(STATS_KEY);renderStatistics();}});

  // Version displayed must describe the executing app.js, not a newer
  // build-info.json downloaded into an older tab after publication.
  el("app-version").textContent=`Version ${APP_CODE_VERSION}`;
  el("mobile-version").textContent=`v${APP_CODE_VERSION}`;
  fetch("./build-info.json",{cache:"no-store"}).then(r=>r.ok?r.json():null).then(info=>{
    const published = info?.version;
    if (isNewerPublishedVersion(published)) {
      el("app-version").textContent=`Running v${APP_CODE_VERSION} · Update v${published} available`;
      el("mobile-version").textContent=`v${APP_CODE_VERSION} · Update available`;
      el("build-reference").textContent="";
      // A game already in progress must never be discarded automatically.
      // The player explicitly approves a refresh to load the new code.
      if (typeof window.confirm === "function" &&
          window.confirm(`Lipfty v${published} is published, but this tab is running v${APP_CODE_VERSION}. Reload now to use the new game code?`)) {
        window.location.reload();
      }
      return;
    }
    const ref=info?.commit||info?.gitCommit||"";
    el("build-reference").textContent=ref?` · ${String(ref).slice(0,7)}`:"";
  }).catch(()=>{});
  let pendingUpdateRegistration = null;
  let updatePromptHandled = false;
  let reloadingForUpdate = false;
  function maybeOfferUpdate(){
    const registration = pendingUpdateRegistration;
    if (updatePromptHandled || !registration?.waiting || gameIsInProgress()) return;
    updatePromptHandled = true;
    if (confirm("A new version of Lipfty is available. Update now?")) {
      registration.waiting.postMessage({type:"SKIP_WAITING"});
    }
  }
  function registerServiceWorker(){
    if (!("serviceWorker" in navigator) || location.protocol === "file:") return;
    navigator.serviceWorker.addEventListener("controllerchange",()=>{
      if (reloadingForUpdate) return;
      reloadingForUpdate = true;
      location.reload();
    });
    navigator.serviceWorker.register("service-worker.js",{scope:"./"}).then(registration=>{
      const rememberWaiting = () => { pendingUpdateRegistration = registration; maybeOfferUpdate(); };
      if (registration.waiting) rememberWaiting();
      registration.addEventListener("updatefound",()=>{
        const worker = registration.installing;
        if (!worker) return;
        worker.addEventListener("statechange",()=>{
          if (worker.state === "installed" && navigator.serviceWorker.controller) rememberWaiting();
        });
      });
    }).catch(()=>{});
  }

  registerServiceWorker();
  startGame();
})();





