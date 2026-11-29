(() => {
  "use strict";

  const BUILD = "20260829-portfolio-v07";
  const STORAGE_KEY = "fourth-floor-player-archive-v1";
  const ROUTE_BEATS = ["OPN", "N01", "N02", "N03", "N04", "N05", "N06", "N07"];

  const dom = Object.fromEntries([
    "title-screen", "play-screen", "ending-screen", "build-progress", "build-progress-bar", "build-detail",
    "start-button", "preview-button", "archive-button", "story-video", "preload-video", "subtitle-track", "stage", "viewport-blackout",
    "player-header", "player-footer", "route-label", "scene-label", "sound-button", "exit-button",
    "continuity-ribbon", "choice-panel", "choice-prompt", "choice-list", "interaction-layer",
    "playback-gate", "gate-title", "gate-copy", "gate-button", "chapter-progress-bar",
    "chapter-progress-copy", "route-beats", "ending-facts", "restart-button", "ending-image",
    "ending-type", "ending-title", "ending-description", "ending-quote", "dossier-button", "ending-archive-button",
    "archive-panel", "archive-close-button", "archive-start-button", "archive-runtime", "archive-candidates",
    "archive-choices", "archive-endings", "archive-duration", "archive-branch-map", "archive-acceptance-bar", "archive-acceptance-copy",
    "dossier-panel", "dossier-close-button", "dossier-ending-code", "dossier-ending-title", "dossier-progress",
    "dossier-verdict", "dossier-deviation-value", "dossier-deviation-bar", "dossier-exposure-value", "dossier-exposure-bar",
    "dossier-interest-value", "dossier-interest-bar", "dossier-timeline", "dossier-facts", "dossier-unexplored",
    "rewind-button", "dossier-restart-button", "dossier-archive-button",
  ].map((id) => [id.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase()), document.getElementById(id)]));

  let manifest = null;
  let route = null;
  let assets = new Map();
  let scenes = new Map();
  let muted = false;
  let running = false;
  let previewMode = false;
  let currentScene = null;
  let currentAspect = 16 / 9;
  let accumulatedSeconds = 0;
  let completedClips = 0;
  let activeRetry = null;
  let minigameCleanup = null;
  let currentEndingId = null;
  let state = freshState();

  function freshState() {
    return {
      deviation: 0,
      exposure: 0,
      interest: 0,
      facts: {
        fourth_floor_seen: false,
        knife_owner: "林述",
        shared_secret: false,
        saved_support: false,
        contract_cut: false,
        creator_mark: false,
        world_rewritten: false,
      },
      choices: [],
      history: [],
      checkpoints: [],
    };
  }

  async function init() {
    bindControls();
    try {
      const response = await fetch(`game_assets/manifest.json?v=${BUILD}`, { cache: "no-store" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      manifest = await response.json();
      if (manifest.schema_version !== "3.0.0") throw new Error("素材账本不是完整分支场景结构");
      route = manifest.game;
      assets = new Map((manifest.assets || []).map((asset) => [asset.asset_id, asset]));
      scenes = new Map((route.scenes || []).map((scene) => [scene.scene_id, scene]));
      const audit = preflight();
      renderBuildState(audit);
      renderArchive(audit);
      globalThis.GAME_RUNTIME_ASSET_AUDIT = audit;
      if (new URLSearchParams(location.search).get("mode") === "evaluator") openArchive();
    } catch (error) {
      dom.buildProgress.textContent = "素材账本读取失败";
      dom.buildDetail.textContent = String(error?.message || error);
      dom.startButton.textContent = "无法启动";
      dom.startButton.disabled = true;
      document.body.classList.add("has-runtime-error");
      globalThis.GAME_RUNTIME_ASSET_AUDIT = { ready: false, error: String(error?.message || error) };
    }
  }

  function preflight() {
    const required = [];
    const directWorkpackPaths = [];
    const invalidAssets = [];
    for (const scene of route.scenes || []) {
      required.push(...(scene.clips || []));
      if (scene.minigame_clip) required.push(scene.minigame_clip);
    }
    const uniqueRequired = [...new Set(required)];
    for (const assetId of uniqueRequired) {
      const asset = assets.get(assetId);
      const file = asset?.file || "";
      if (file && !file.startsWith("game_assets/videos/")) directWorkpackPaths.push(file);
      if (!asset || !asset.promotion_eligible || asset.technical_status !== "passed" ||
          String(asset.motion_class || "").startsWith("rejected") || !file.startsWith("game_assets/videos/")) {
        invalidAssets.push(assetId);
      }
    }
    const fallbackEligible = (manifest.assets || []).filter((asset) => asset.route_class === "replaceable_fallback" && asset.promotion_eligible);
    return {
      ready: invalidAssets.length === 0 && fallbackEligible.length === 0 && directWorkpackPaths.length === 0,
      buildId: manifest.build_id,
      routeId: route.game_id,
      requiredAssets: uniqueRequired.length,
      approvedAssets: uniqueRequired.length - invalidAssets.length,
      missingOrUnapproved: invalidAssets,
      fallbackEligible: fallbackEligible.map((asset) => asset.asset_id),
      directWorkpackPaths,
      approvedVideoSeconds: route.runtime_asset_seconds,
      dynamicAspect: true,
      sceneContract: "pre_choice -> one of three choices/minigame -> result -> bridge -> next pre_choice",
    };
  }

  function renderBuildState(audit) {
    const percent = audit.requiredAssets ? audit.approvedAssets / audit.requiredAssets * 100 : 0;
    dom.buildProgressBar.style.width = `${percent}%`;
    dom.buildProgress.textContent = `${audit.approvedAssets} / ${audit.requiredAssets} 段已通过`;
    if (audit.ready) {
      dom.buildDetail.textContent = `${route.branch_choices} 个选择结果·${route.ending_count} 个章节结局·三种动态互动`;
      dom.startButton.disabled = false;
      dom.startButton.textContent = "开始故事";
      dom.previewButton.hidden = true;
      document.body.classList.remove("has-runtime-error");
    } else {
      dom.buildDetail.textContent = `${audit.missingOrUnapproved.length} 段现有素材未通过运行时预检；不会用已否定镜头替代。`;
      dom.startButton.disabled = true;
      dom.startButton.textContent = "完整分支版尚未就绪";
      dom.previewButton.hidden = false;
      dom.previewButton.textContent = `技术预览·${formatTime(audit.approvedVideoSeconds)}`;
      document.body.classList.add("has-runtime-error");
    }
  }

  function renderArchive(audit) {
    const candidates = manifest.production_stats.candidate_videos;
    const accepted = audit.approvedAssets;
    const acceptance = candidates ? accepted / candidates * 100 : 0;
    dom.archiveRuntime.textContent = `${accepted} / ${audit.requiredAssets}`;
    dom.archiveCandidates.textContent = `${candidates} → ${accepted}`;
    dom.archiveChoices.textContent = String(route.branch_choices || Object.keys(route.choices || {}).length);
    dom.archiveEndings.textContent = String(route.ending_count || Object.keys(route.endings || {}).length);
    dom.archiveDuration.textContent = `${route.typical_total_minutes || "3–6"} min`;
    dom.archiveAcceptanceBar.style.width = `${acceptance}%`;
    dom.archiveAcceptanceCopy.textContent = `${accepted} / ${candidates}`;
    const groups = Array.from({ length: Number(route.choice_groups || 7) }, (_, index) => `N0${index + 1}`);
    const nodes = [
      ["OPN", "进入正文"],
      ...groups.map((group) => [group, `${Object.values(route.choices || {}).filter((choice) => choice.group === group).length} 个选择结果`]),
      ["E01–03", "行为解锁终局"],
    ];
    dom.archiveBranchMap.innerHTML = nodes.map(([name, description], index) =>
      `<div class="branch-node${index === nodes.length - 1 ? " is-ending" : ""}"><strong>${name}</strong><span>${description}</span></div>`
    ).join("");
  }

  function openArchive() {
    if (!dom.archivePanel.hidden) return;
    document.body.classList.add("is-evaluator");
    dom.archivePanel.hidden = false;
    history.replaceState(null, "", `${location.pathname}?mode=evaluator`);
    requestAnimationFrame(() => dom.archiveCloseButton.focus());
  }

  function closeArchive() {
    dom.archivePanel.hidden = true;
    document.body.classList.remove("is-evaluator");
    history.replaceState(null, "", location.pathname);
    if (!dom.endingScreen.hidden) dom.endingArchiveButton.focus();
    else dom.archiveButton.focus();
  }

  function openDossier() {
    if (!currentEndingId) return;
    renderDossier(currentEndingId);
    dom.dossierPanel.hidden = false;
    requestAnimationFrame(() => dom.dossierCloseButton.focus());
  }

  function closeDossier() {
    dom.dossierPanel.hidden = true;
    if (!dom.endingScreen.hidden) dom.dossierButton.focus();
  }

  function bindControls() {
    dom.startButton.addEventListener("click", () => start(false));
    dom.previewButton.addEventListener("click", () => start(true));
    dom.archiveButton.addEventListener("click", openArchive);
    dom.archiveCloseButton.addEventListener("click", closeArchive);
    dom.archiveStartButton.addEventListener("click", () => { closeArchive(); start(false); });
    dom.soundButton.addEventListener("click", toggleSound);
    dom.exitButton.addEventListener("click", exitToTitle);
    dom.restartButton.addEventListener("click", () => start(false));
    dom.dossierButton.addEventListener("click", openDossier);
    dom.endingArchiveButton.addEventListener("click", openArchive);
    dom.dossierCloseButton.addEventListener("click", closeDossier);
    dom.rewindButton.addEventListener("click", rewindToLastChoice);
    dom.dossierRestartButton.addEventListener("click", () => { closeDossier(); start(false); });
    dom.dossierArchiveButton.addEventListener("click", () => { closeDossier(); openArchive(); });
    document.querySelectorAll("[data-close-panel]").forEach((element) => element.addEventListener("click", () => {
      if (element.dataset.closePanel === "archive") closeArchive();
      if (element.dataset.closePanel === "dossier") closeDossier();
    }));
    dom.gateButton.addEventListener("click", () => activeRetry?.());
    window.addEventListener("keydown", onKeydown);
    window.addEventListener("resize", () => applyAspect(currentAspect, false));
  }

  async function start(asPreview) {
    if (running) stopPlayback();
    running = true;
    previewMode = asPreview;
    state = freshState();
    currentEndingId = null;
    accumulatedSeconds = 0;
    completedClips = 0;
    renderFacts();
    renderRouteBeats(0);
    showScreen("play");
    if (previewMode) {
      dom.routeLabel.textContent = "已审核镜头·技术预览";
      dom.sceneLabel.textContent = "原生画幅切换与连续播放";
      const clips = route.scenes.flatMap((scene) => [...(scene.clips || []), scene.minigame_clip || []])
        .flat()
        .filter((assetId, index, list) => list.indexOf(assetId) === index && isEligible(assetId));
      try {
        await playSequence(clips);
        showGate("技术预览完成", "已审核镜头可连续播放，未生成镜头没有使用静态图或旧兜底替代。", exitToTitle, "返回标题");
      } catch (error) {
        failPlayback(error);
      }
      return;
    }
    if (!preflight().ready) return failPlayback(new Error("完整分支版尚未通过全量素材预检"));
    dom.routeLabel.textContent = "第一章·互动影游";
    await runScene(route.initial_scene);
  }

  async function runScene(sceneId) {
    if (!running) return;
    const scene = scenes.get(sceneId);
    if (!scene) return failPlayback(new Error(`场景账本缺失：${sceneId}`));
    currentScene = scene;
    dom.sceneLabel.textContent = scene.label;
    renderRouteBeats(beatIndex(sceneId));
    hideChoice();
    try {
      if (scene.clips?.length) await playSequence(scene.clips);
      if (!running) return;
      if (scene.choice_ids?.length) return showChoices(scene);
      if (scene.minigame) return startMinigame(scene);
      if (scene.ending_id) return showEnding(scene.ending_id);
      if (scene.next) return runScene(scene.next);
      throw new Error(`场景没有后续接口：${sceneId}`);
    } catch (error) {
      failPlayback(error);
    }
  }

  async function playSequence(clipIds) {
    const records = clipIds.map((assetId) => {
      const asset = assets.get(assetId);
      if (!asset || !asset.promotion_eligible || asset.technical_status !== "passed" || !asset.file) {
        throw new Error(`未准入镜头：${assetId}`);
      }
      return asset;
    });
    for (let index = 0; index < records.length; index += 1) {
      if (!running) return;
      preload(records[index + 1]);
      await playClip(records[index]);
      completedClips += 1;
      accumulatedSeconds += Number(records[index].duration_seconds || 0);
    }
  }

  async function playClip(asset) {
    await applyAspect(Number(asset.aspect_ratio || asset.width / asset.height || 16 / 9), true);
    return new Promise((resolve) => {
      const video = dom.storyVideo;
      const attempt = () => {
        hideGate();
        video.onpause = null;
        video.pause();
        video.loop = false;
        video.muted = muted;
        video.onended = () => {
          dom.playScreen.classList.remove("is-playing");
          resolve();
        };
        video.onerror = () => {
          dom.playScreen.classList.remove("is-playing");
          showGate("镜头加载失败", `${asset.asset_id} 没有使用替代素材。可重试该审核原片。`, attempt, "重试原片");
        };
        video.onloadedmetadata = () => {
          const loadedFile = decodeURIComponent(new URL(video.currentSrc || video.src, location.href).pathname).split("/").pop();
          const expectedFile = String(asset.file).split("/").pop();
          if (loadedFile !== expectedFile) return;
          const expected = `${asset.width}x${asset.height}`;
          const actual = `${video.videoWidth}x${video.videoHeight}`;
          if (expected !== actual) console.warn(`dimension mismatch ${asset.asset_id}: ${expected} != ${actual}`);
        };
        video.ontimeupdate = () => updateProgress(asset);
        video.onpause = () => {
          if (!running || video.ended || video.currentTime < .08 || dom.choicePanel.hidden === false) return;
          dom.playScreen.classList.remove("is-playing");
          showGate("剧情意外暂停", "当前审核原片停在中途；从原位置继续，不跳镜头、不换兜底。", () => {
            video.play().then(() => {
              hideGate();
              dom.playScreen.classList.add("is-playing");
            }).catch(() => {});
          }, "从原位置继续");
        };
        setSubtitle(asset.subtitle_file);
        const source = `${asset.file}?v=${BUILD}`;
        if (video.getAttribute("src") !== source) video.src = source;
        video.load();
        video.play().then(() => {
          dom.playScreen.classList.add("is-playing");
        }).catch(() => {
          dom.playScreen.classList.remove("is-playing");
          showGate("点击继续播放", "浏览器等待你确认声音播放。", () => video.play().then(() => {
            hideGate();
            dom.playScreen.classList.add("is-playing");
          }), "继续剧情");
        });
      };
      attempt();
    });
  }

  function preload(asset) {
    if (!asset?.file) return;
    const source = `${asset.file}?v=${BUILD}`;
    if (dom.preloadVideo.getAttribute("src") !== source) {
      dom.preloadVideo.src = source;
      dom.preloadVideo.load();
    }
  }

  async function applyAspect(ratio, animate) {
    if (!Number.isFinite(ratio) || ratio <= 0) ratio = 16 / 9;
    const changed = Math.abs(ratio - currentAspect) > .015;
    if (animate && changed) {
      dom.playScreen.classList.add("is-aspect-changing");
      await delay(125);
    }
    currentAspect = ratio;
    dom.stage.style.setProperty("--stage-ratio", String(ratio));
    dom.stage.dataset.aspect = ratio >= 1.55 ? "16:9" : ratio >= 1.15 ? "4:3" : ratio >= .92 ? "1:1" : "9:16";
    if (animate && changed) {
      await delay(125);
      dom.playScreen.classList.remove("is-aspect-changing");
    }
  }

  function setSubtitle(path) {
    const track = dom.subtitleTrack;
    if (!path) {
      track.removeAttribute("src");
      return;
    }
    track.src = `${path}?v=${BUILD}`;
    track.default = true;
    queueMicrotask(() => {
      if (dom.storyVideo.textTracks[0]) dom.storyVideo.textTracks[0].mode = "showing";
    });
  }

  function showChoices(scene) {
    dom.playScreen.classList.remove("is-playing");
    dom.choicePrompt.textContent = scene.prompt || "你要怎么做？";
    dom.choiceList.innerHTML = "";
    for (const choiceId of scene.choice_ids) {
      const choice = route.choices[choiceId];
      if (!choice) return failPlayback(new Error(`选择接口缺失：${choiceId}`));
      const available = choiceAvailable(choice);
      const button = document.createElement("button");
      button.type = "button";
      button.className = `choice-button${available ? "" : " is-locked"}`;
      button.disabled = !available;
      button.innerHTML = `<b>${choice.label}</b><span><strong>${choice.text}</strong><small>${choice.hint}</small></span><em>${available ? "选择 →" : "未解锁"}</em>`;
      if (available) button.addEventListener("click", () => selectChoice(choiceId, choice));
      dom.choiceList.appendChild(button);
    }
    dom.choicePanel.hidden = false;
    renderFacts();
  }

  function choiceAvailable(choice) {
    if (choice.unlock === "e02") return state.facts.shared_secret || state.interest >= 30;
    if (choice.unlock === "e03") return state.deviation >= 55;
    return true;
  }

  function hideChoice() {
    dom.choicePanel.hidden = true;
    dom.choiceList.innerHTML = "";
  }

  function selectChoice(choiceId, choice) {
    hideChoice();
    state.checkpoints.push({
      sceneId: currentScene?.scene_id,
      snapshot: snapshotState(),
    });
    for (const key of ["deviation", "exposure", "interest"]) {
      state[key] += Number(choice.effects?.[key] || 0);
    }
    Object.assign(state.facts, choice.facts || {});
    state.choices.push(choiceId);
    state.history.push({
      choiceId,
      group: choice.group,
      label: choice.label,
      text: choice.text,
      hint: choice.hint,
      effects: { ...(choice.effects || {}) },
    });
    persistExploration(choiceId);
    renderFacts();
    runScene(choice.next);
  }

  function snapshotState() {
    return {
      deviation: state.deviation,
      exposure: state.exposure,
      interest: state.interest,
      facts: { ...state.facts },
      choices: [...state.choices],
      history: state.history.map((entry) => ({ ...entry, effects: { ...entry.effects } })),
    };
  }

  async function startMinigame(scene) {
    const asset = assets.get(scene.minigame_clip);
    if (!isEligible(scene.minigame_clip)) return failPlayback(new Error(`互动视频未准入：${scene.minigame_clip}`));
    await startLoop(asset);
    if (scene.minigame === "chase") return chaseGame(scene);
    if (scene.minigame === "rescue") return rescueGame(scene);
    if (scene.minigame === "contract") return contractGame(scene);
    return failPlayback(new Error(`未知互动：${scene.minigame}`));
  }

  async function startLoop(asset) {
    await applyAspect(Number(asset.aspect_ratio || 16 / 9), true);
    const video = dom.storyVideo;
    video.onpause = null;
    video.pause();
    setSubtitle(null);
    video.src = `${asset.file}?v=${BUILD}`;
    video.loop = true;
    video.muted = muted;
    video.load();
    await video.play().catch(() => {});
    video.onpause = () => {
      if (!running || video.ended || dom.interactionLayer.hidden) return;
      dom.playScreen.classList.remove("is-playing");
      showGate("互动背景暂停", "从当前动态背景继续互动。", () => {
        video.play().then(() => {
          hideGate();
          dom.playScreen.classList.add("is-playing");
        }).catch(() => {});
      }, "继续互动");
    };
    dom.playScreen.classList.add("is-playing");
  }

  function stopLoop() {
    dom.storyVideo.onpause = null;
    dom.storyVideo.loop = false;
    dom.storyVideo.pause();
    dom.playScreen.classList.remove("is-playing");
    dom.interactionLayer.hidden = true;
    dom.interactionLayer.innerHTML = "";
    minigameCleanup?.();
    minigameCleanup = null;
  }

  function chaseGame(scene) {
    const beats = [
      ["left", "左闪", "左侧招牌坠落"], ["slide", "滑行", "卷帘门正在落下"],
      ["right", "右闪", "地砖从中间开裂"], ["jump", "跃起", "跨过前方断层"],
      ["left", "冲进左侧通道", "手电光就在雾后"],
    ];
    let step = 0;
    let misses = 0;
    dom.interactionLayer.hidden = false;
    dom.interactionLayer.innerHTML = `<div class="interaction-hud"><div class="interaction-topline"><span>追逐·保持移动</span><b>0 / ${beats.length}</b></div><div class="interaction-cue"><strong></strong><small></small></div><div class="chase-controls"><button data-action="left">←<span>左闪</span></button><button data-action="slide">↓<span>滑行</span></button><button data-action="jump">↑<span>跃起</span></button><button data-action="right">→<span>右闪</span></button></div></div>`;
    const render = () => {
      const beat = beats[step];
      if (!beat) return completeMinigame(scene);
      dom.interactionLayer.querySelector(".interaction-cue strong").textContent = beat[1];
      dom.interactionLayer.querySelector(".interaction-cue small").textContent = beat[2];
      dom.interactionLayer.querySelector(".interaction-topline b").textContent = `${step} / ${beats.length}`;
      dom.interactionLayer.querySelectorAll("[data-action]").forEach((button) => button.classList.toggle("is-cued", button.dataset.action === beat[0]));
    };
    const input = (action) => {
      if (action === beats[step]?.[0]) {
        step += 1;
        render();
      } else {
        misses += 1;
        if (misses >= 3) {
          stopLoop();
          return showGate("追逐失败", "现有死亡镜头未通过人物一致性审核；从追逐互动重试。", () => startMinigame(scene), "重试追逐");
        }
      }
    };
    dom.interactionLayer.querySelectorAll("[data-action]").forEach((button) => button.addEventListener("pointerdown", () => input(button.dataset.action)));
    minigameCleanup = () => {};
    currentScene._input = input;
    render();
  }

  function rescueGame(scene) {
    const points = [[22, 68], [52, 28], [80, 54]];
    let step = 0;
    dom.interactionLayer.hidden = false;
    dom.interactionLayer.innerHTML = `<div class="interaction-hud"><div class="interaction-topline"><span>救援·切断契约锚点</span><b>0 / 3</b></div><div class="rescue-field"></div><div class="interaction-cue"><strong>锁定发亮锚点</strong><small>点击·或按空格</small></div></div>`;
    const field = dom.interactionLayer.querySelector(".rescue-field");
    points.forEach(([x, y], index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `rescue-anchor${index === 0 ? " is-active" : ""}`;
      button.style.left = `${x}%`;
      button.style.top = `${y}%`;
      button.setAttribute("aria-label", `锚点 ${index + 1}`);
      button.addEventListener("pointerdown", () => strike(index));
      field.appendChild(button);
    });
    const strike = (index) => {
      if (index !== step) return;
      const buttons = [...field.children];
      buttons[step].classList.remove("is-active");
      buttons[step].classList.add("is-cut");
      step += 1;
      dom.interactionLayer.querySelector(".interaction-topline b").textContent = `${step} / 3`;
      if (step >= points.length) return completeMinigame(scene);
      buttons[step].classList.add("is-active");
    };
    currentScene._input = () => strike(step);
    minigameCleanup = () => {};
  }

  function contractGame(scene) {
    const points = [[110, 470], [260, 390], [405, 430], [530, 315], [680, 250], [850, 125]];
    let step = 0;
    let dragging = false;
    dom.interactionLayer.hidden = false;
    dom.interactionLayer.innerHTML = `<div class="interaction-hud"><div class="interaction-topline"><span>切约·沿蓝色锚点拖动刀锋</span><b>0 / ${points.length}</b></div><div class="contract-board"><svg class="contract-line" viewBox="0 0 960 560" preserveAspectRatio="none"><polyline points="${points.map((point) => point.join(",")).join(" ")}"></polyline>${points.map(([x,y], index) => `<circle data-point="${index}" cx="${x}" cy="${y}" r="18"></circle>`).join("")}</svg></div></div>`;
    const board = dom.interactionLayer.querySelector(".contract-board");
    const circles = [...board.querySelectorAll("circle")];
    const check = (event) => {
      const rect = board.getBoundingClientRect();
      const x = (event.clientX - rect.left) / rect.width * 960;
      const y = (event.clientY - rect.top) / rect.height * 560;
      const target = points[step];
      if (!target || Math.hypot(x - target[0], y - target[1]) > 68) return;
      circles[step].classList.add("is-cut");
      step += 1;
      dom.interactionLayer.querySelector(".interaction-topline b").textContent = `${step} / ${points.length}`;
      if (step >= points.length) completeMinigame(scene);
    };
    board.addEventListener("pointerdown", (event) => { dragging = true; board.setPointerCapture(event.pointerId); check(event); });
    board.addEventListener("pointermove", (event) => { if (dragging) check(event); });
    board.addEventListener("pointerup", () => { dragging = false; });
    currentScene._input = () => {
      const target = points[step];
      if (!target) return;
      circles[step].classList.add("is-cut");
      step += 1;
      dom.interactionLayer.querySelector(".interaction-topline b").textContent = `${step} / ${points.length}`;
      if (step >= points.length) completeMinigame(scene);
    };
    minigameCleanup = () => { dragging = false; };
  }

  function completeMinigame(scene) {
    stopLoop();
    if (scene.minigame === "rescue") state.facts.saved_support = true;
    if (scene.minigame === "contract") state.facts.contract_cut = true;
    renderFacts();
    runScene(scene.next);
  }

  function showEnding(endingId) {
    const ending = route.endings?.[endingId];
    if (!ending) return failPlayback(new Error(`结局账本缺失：${endingId}`));
    currentEndingId = endingId;
    running = false;
    stopPlayback(false);
    dom.endingImage.src = ending.image;
    dom.endingImage.alt = ending.title;
    dom.endingType.textContent = ending.type;
    dom.endingTitle.textContent = ending.title;
    dom.endingDescription.textContent = ending.description;
    dom.endingQuote.textContent = `“${ending.quote}”`;
    persistEnding(endingId);
    renderEndingFacts(endingId);
    showScreen("ending");
  }

  function renderFacts() {
    const facts = [];
    if (state.facts.fourth_floor_seen) facts.push("四楼已被看见");
    if (state.facts.knife_owner && state.facts.knife_owner !== "林述") facts.push(`${state.facts.knife_owner}持刀`);
    if (state.facts.shared_secret) facts.push("秘密交易成立");
    if (state.facts.saved_support) facts.push("赵鹤鸣存活");
    if (state.facts.creator_mark) facts.push("创造者痕迹");
    dom.continuityRibbon.innerHTML = facts.map((fact) => `<b>${fact}</b>`).join("");
    dom.continuityRibbon.hidden = facts.length === 0;
  }

  function renderEndingFacts(endingId) {
    const labels = [];
    if (state.facts.fourth_floor_seen) labels.push("四楼已被看见");
    if (state.facts.knife_owner && state.facts.knife_owner !== "林述") labels.push(`${state.facts.knife_owner}持刀`);
    if (state.facts.shared_secret) labels.push("秘密交易成立");
    labels.push(state.facts.saved_support ? "赵鹤鸣存活" : "赵鹤鸣未获救");
    if (state.facts.contract_cut) labels.push("主契约已切断");
    if (state.facts.world_rewritten) labels.push("规则已重写");
    if (labels.length === 1) labels.unshift(route.endings?.[endingId]?.title || "章节终局");
    dom.endingFacts.innerHTML = labels.map((label) => `<b>✓ ${label}</b>`).join("");
  }

  function renderDossier(endingId) {
    const ending = route.endings[endingId];
    const progress = readProgress();
    const explored = new Set(progress.choices || []);
    const discovered = new Set(progress.endings || []);
    dom.dossierEndingCode.textContent = `${ending.type} · ${endingId}`;
    dom.dossierEndingTitle.textContent = ending.title;
    dom.dossierProgress.textContent = `已发现结局 ${discovered.size} / ${route.ending_count} · 已探索选择 ${explored.size} / ${route.branch_choices}`;
    dom.dossierVerdict.textContent = buildRuleVerdict(endingId);
    setVector("deviation", state.deviation);
    setVector("exposure", state.exposure);
    setVector("interest", state.interest);

    dom.dossierTimeline.innerHTML = state.history.map((entry) => {
      const effect = effectLabel(entry.effects);
      return `<li><b>${entry.group?.replace("N0", "") || entry.label}</b><span><strong>${entry.text}</strong><small>${entry.group}${effect ? ` · ${effect}` : " · 保持状态"}</small></span></li>`;
    }).join("") || "<li><span><strong>这条路线没有留下可读取的选择记录。</strong></span></li>";

    const facts = storyFactLabels();
    dom.dossierFacts.innerHTML = facts.map((fact) => `<b>${fact}</b>`).join("") || "<b>规则尚未留下稳定事实</b>";

    const unexplored = [];
    for (const selected of state.history) {
      const alternatives = Object.entries(route.choices || {}).filter(([choiceId, choice]) => choice.group === selected.group && choiceId !== selected.choiceId);
      for (const [choiceId, choice] of alternatives) {
        if (!explored.has(choiceId)) unexplored.push(`<div><span>${choice.group}${choice.label}</span>${choice.text}</div>`);
      }
    }
    dom.dossierUnexplored.innerHTML = unexplored.slice(0, 8).join("") || "<div>这条路线相邻的选择已全部探索。</div>";
    dom.rewindButton.disabled = state.checkpoints.length === 0;
  }

  function setVector(key, value) {
    const numeric = Math.max(0, Number(value || 0));
    dom[`dossier${key[0].toUpperCase()}${key.slice(1)}Value`].textContent = String(numeric);
    dom[`dossier${key[0].toUpperCase()}${key.slice(1)}Bar`].style.width = `${Math.min(100, numeric)}%`;
  }

  function effectLabel(effects = {}) {
    return [["deviation", "偏离"], ["exposure", "暴露"], ["interest", "关注"]]
      .filter(([key]) => Number(effects[key] || 0) !== 0)
      .map(([key, label]) => `${label} +${Number(effects[key])}`)
      .join(" · ");
  }

  function storyFactLabels() {
    const labels = [];
    if (state.facts.fourth_floor_seen) labels.push("四楼已被看见");
    if (state.facts.knife_owner) labels.push(`${state.facts.knife_owner}持有蝴蝶刀`);
    if (state.facts.shared_secret) labels.push("与符玘南的秘密交易成立");
    labels.push(state.facts.saved_support ? "赵鹤鸣获救并存活" : "赵鹤鸣没有得到救援");
    if (state.facts.contract_cut) labels.push("主契约被刀锋切断");
    if (state.facts.creator_mark) labels.push("规则识别到创造者痕迹");
    if (state.facts.world_rewritten) labels.push("作者权限重写了世界规则");
    return labels;
  }

  function buildRuleVerdict(endingId) {
    const dominant = [["偏离", state.deviation], ["暴露", state.exposure], ["关注", state.interest]]
      .sort((left, right) => right[1] - left[1])[0];
    const verdicts = {
      E01: "你选择了让秩序继续运转。出口接受了服从，但故事仍把一个名字留在四楼。",
      E02: "你把共同秘密置于既定规则之前。信任没有让危险消失，却让你们第一次拥有同一条退路。",
      E03: "你持续偏离原著，直到规则承认作者已经失去控制。自由因此发生，保护也同时终止。",
    };
    const coda = dominant[1] > 0 ? `本次选择向量以“${dominant[0]}”为主导（${dominant[1]}）。` : "本次路线没有形成单一主导倾向。";
    return `${verdicts[endingId] || "规则记录了你的选择。"}${coda}`;
  }

  function readProgress() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
      return { endings: parsed.endings || [], choices: parsed.choices || [] };
    } catch {
      return { endings: [], choices: [] };
    }
  }

  function writeProgress(progress) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(progress)); } catch {}
  }

  function persistExploration(choiceId) {
    const progress = readProgress();
    progress.choices = [...new Set([...progress.choices, choiceId])];
    writeProgress(progress);
  }

  function persistEnding(endingId) {
    const progress = readProgress();
    progress.endings = [...new Set([...progress.endings, endingId])];
    writeProgress(progress);
  }

  function rewindToLastChoice() {
    const checkpoint = state.checkpoints[state.checkpoints.length - 1];
    if (!checkpoint?.sceneId) return;
    const remaining = state.checkpoints.slice(0, -1);
    const snapshot = checkpoint.snapshot;
    closeDossier();
    stopPlayback(false);
    running = true;
    currentEndingId = null;
    state = {
      deviation: snapshot.deviation,
      exposure: snapshot.exposure,
      interest: snapshot.interest,
      facts: { ...snapshot.facts },
      choices: [...snapshot.choices],
      history: snapshot.history.map((entry) => ({ ...entry, effects: { ...entry.effects } })),
      checkpoints: remaining,
    };
    const scene = scenes.get(checkpoint.sceneId);
    if (!scene) return failPlayback(new Error("最近的关键选择无法恢复"));
    currentScene = scene;
    showScreen("play");
    dom.sceneLabel.textContent = scene.label;
    renderRouteBeats(beatIndex(scene.scene_id));
    renderFacts();
    showChoices(scene);
  }

  function updateProgress(asset) {
    const video = dom.storyVideo;
    const clipDuration = Number(asset.duration_seconds || video.duration || 0);
    const approvedTotal = Math.max(1, Number(route.typical_route_video_seconds || clipDuration));
    const current = accumulatedSeconds + Math.min(clipDuration, Number(video.currentTime || 0));
    dom.chapterProgressBar.style.width = `${Math.min(100, current / approvedTotal * 100)}%`;
    dom.chapterProgressCopy.textContent = `${formatTime(current)}·${currentScene?.label || "完整分支"}`;
  }

  function renderRouteBeats(index) {
    dom.routeBeats.innerHTML = ROUTE_BEATS.map((_, beat) => `<i class="${beat < index ? "is-past" : beat === index ? "is-current" : ""}"></i>`).join("");
  }

  function beatIndex(sceneId) {
    if (sceneId === "OPN") return 0;
    const match = String(sceneId).match(/^N0?(\d)/);
    return match ? Math.min(7, Number(match[1])) : 7;
  }

  function toggleSound() {
    muted = !muted;
    dom.storyVideo.muted = muted;
    dom.soundButton.textContent = muted ? "声音·关" : "声音·开";
    dom.soundButton.setAttribute("aria-pressed", String(!muted));
  }

  function onKeydown(event) {
    if (event.code === "Escape" && !dom.dossierPanel.hidden) {
      event.preventDefault();
      closeDossier();
      return;
    }
    if (event.code === "Escape" && !dom.archivePanel.hidden) {
      event.preventDefault();
      closeArchive();
      return;
    }
    if (event.code === "Escape" && running) {
      event.preventDefault();
      exitToTitle();
      return;
    }
    if (dom.playbackGate.hidden === false && (event.code === "Space" || event.key === "Enter")) {
      event.preventDefault();
      return activeRetry?.();
    }
    if (!dom.choicePanel.hidden && /^Digit[1-3]$/.test(event.code)) {
      const button = dom.choiceList.querySelectorAll("button")[Number(event.code.slice(-1)) - 1];
      if (button && !button.disabled) button.click();
      return;
    }
    if (!running || dom.interactionLayer.hidden) return;
    const mapping = { ArrowLeft: "left", KeyA: "left", ArrowDown: "slide", KeyS: "slide", ArrowUp: "jump", KeyW: "jump", ArrowRight: "right", KeyD: "right" };
    if (mapping[event.code]) {
      event.preventDefault();
      currentScene?._input?.(mapping[event.code]);
    } else if (event.code === "Space") {
      event.preventDefault();
      currentScene?._input?.("space");
    }
  }

  function isEligible(assetId) {
    const asset = assets.get(assetId);
    return Boolean(asset?.promotion_eligible && asset?.technical_status === "passed" && asset?.file?.startsWith("game_assets/videos/"));
  }

  function showGate(title, copy, action, label) {
    activeRetry = action;
    dom.gateTitle.textContent = title;
    dom.gateCopy.textContent = copy;
    dom.gateButton.textContent = label || "继续播放";
    dom.playbackGate.hidden = false;
  }

  function hideGate() {
    activeRetry = null;
    dom.playbackGate.hidden = true;
  }

  function failPlayback(error) {
    dom.playScreen.classList.remove("is-playing");
    showGate("这一段暂时无法继续", `${String(error?.message || error)}。播放器不会自动切换到不一致的替代镜头。`, exitToTitle, "返回标题");
  }

  function stopPlayback(clearRunning = true) {
    if (clearRunning) running = false;
    minigameCleanup?.();
    minigameCleanup = null;
    dom.storyVideo.onpause = null;
    dom.storyVideo.pause();
    dom.storyVideo.loop = false;
    dom.storyVideo.removeAttribute("src");
    dom.storyVideo.load();
    dom.preloadVideo.removeAttribute("src");
    dom.preloadVideo.load();
    dom.playScreen.classList.remove("is-playing", "is-aspect-changing");
    dom.interactionLayer.hidden = true;
    dom.interactionLayer.innerHTML = "";
    hideChoice();
    hideGate();
  }

  function exitToTitle() {
    stopPlayback();
    closeDossier();
    showScreen("title");
  }

  function showScreen(name) {
    const selected = name === "title" ? dom.titleScreen : name === "play" ? dom.playScreen : dom.endingScreen;
    [dom.titleScreen, dom.playScreen, dom.endingScreen].forEach((screen) => {
      const active = screen === selected;
      screen.hidden = !active;
      screen.classList.toggle("is-active", active);
    });
  }

  function formatTime(seconds) {
    const whole = Math.max(0, Math.round(Number(seconds || 0)));
    return `${String(Math.floor(whole / 60)).padStart(2, "0")}:${String(whole % 60).padStart(2, "0")}`;
  }

  function delay(milliseconds) {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
  }

  init();
})();
