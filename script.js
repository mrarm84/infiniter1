// Zoomer Outer - Infinite Regression Zoom Out
// 2D Canvas-based implementation

// State
let photoData = [];
let videoElement = null;
let exportResolution = { width: 1280, height: 720 };
let isPlaying = false;
let previewSpeed = 1;
let animationFrame = null;
let previewStartTime = 0;
let ffmpeg = null;
let ffmpegLoaded = false;
let isPlayingWasOn = false;

const START_DELAY = 1000;

// Selection State
let activeCanvasIndex = -1;
let dragStartPos = null;
let isRealDragging = false;

// Initialize
document.addEventListener('DOMContentLoaded', init);

function init() {
    setupEventListeners();
    setupResolutionButtons();
    loadSavedProgress();
    
    // Global release to ensure we always stop selecting
    window.addEventListener('mouseup', handleGlobalMouseUp);
}

function handleGlobalMouseUp(e) {
    if (activeCanvasIndex === -1) return;
    
    const photo = photoData[activeCanvasIndex];
    
    // DECISION: Was this a drag (Rectangle) or a click (Polygon Point)?
    // Only allow drag-to-rect if NO polygon points have been placed yet
    const hasExistingPoints = photo.tempPoints && photo.tempPoints.length > 0;
    
    if (isRealDragging && !hasExistingPoints) {
        completeDragSelection(activeCanvasIndex);
    } else {
        handlePointClick(activeCanvasIndex);
    }
    
    activeCanvasIndex = -1;
    isRealDragging = false;
    dragStartPos = null;
}

function loadSavedProgress() {
    const saved = localStorage.getItem('zoomer_progress');
    const savedVideo = localStorage.getItem('zoomer_video_url');
    if (savedVideo) {
        document.getElementById('videoUrl').value = savedVideo;
        setTimeout(() => loadVideo(savedVideo), 500);
    }
    if (saved) {
        try {
            const data = JSON.parse(saved);
            photoData = data.map((p, i) => ({
                ...p, id: i, imgElement: null, loaded: false, tempPoints: [], dragPoints: []
            }));
            renderPhotoGrid();
            updateGenerateButton();
            photoData.forEach(p => {
                const img = new Image();
                img.crossOrigin = 'anonymous';
                img.src = p.url;
                img.onload = () => {
                    p.imgElement = img; p.loaded = true;
                    p.width = img.naturalWidth; p.height = img.naturalHeight;
                    refreshCardCanvas(p.id);
                };
            });
        } catch (e) { console.error('Load failed', e); }
    }
}

function saveProgress() {
    const toSave = photoData.map(p => ({
        url: p.url, selection: p.selection, dismissed: p.dismissed, width: p.width, height: p.height
    }));
    localStorage.setItem('zoomer_progress', JSON.stringify(toSave));
    localStorage.setItem('zoomer_video_url', document.getElementById('videoUrl').value);
}

function setupEventListeners() {
    document.getElementById('downloadBtn').addEventListener('click', downloadPhotos);
    document.getElementById('setAllFullBtn').addEventListener('click', setAllPhotosToFull);
    document.getElementById('loadVideoBtn').addEventListener('click', () => loadVideo());
    
    document.getElementById('videoSource').addEventListener('change', (e) => {
        const isFile = e.target.value === 'file';
        document.getElementById('fileUploadGroup').style.display = isFile ? 'block' : 'none';
        document.getElementById('videoUrl').style.display = isFile ? 'none' : 'block';
    });

    document.getElementById('videoFile').addEventListener('change', (e) => {
        if (e.target.files[0]) {
            const localUrl = URL.createObjectURL(e.target.files[0]);
            document.getElementById('videoUrl').value = localUrl;
            loadVideo(localUrl);
        }
    });

    document.getElementById('clearBtn').addEventListener('click', clearAll);
    document.getElementById('generateBtn').addEventListener('click', generatePreview);
    document.getElementById('playPauseBtn').addEventListener('click', togglePlayPause);
    document.getElementById('stopBtn').addEventListener('click', stopPreview);
    document.getElementById('previewSpeed').addEventListener('input', handleSpeedChange);
    
    const slider = document.getElementById('timelineSlider');
    slider.addEventListener('input', handleTimelineSeek);
    slider.addEventListener('mousedown', () => { if (isPlaying) { isPlayingWasOn = true; isPlaying = false; } });
    slider.addEventListener('mouseup', () => { if (isPlayingWasOn) { isPlaying = true; isPlayingWasOn = false; runPreviewLoop(); } });

    document.getElementById('exportBtn').addEventListener('click', exportVideo);
    document.getElementById('closePreviewBtn').addEventListener('click', closePreview);
    document.getElementById('modalCloseX')?.addEventListener('click', closePreview);
}

function setupResolutionButtons() {
    document.querySelectorAll('.resolution-options button').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.resolution-options button').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            exportResolution = { width: parseInt(btn.dataset.width), height: parseInt(btn.dataset.height) };
        });
    });
}

async function downloadPhotos() {
    const searchTerm = document.getElementById('searchTerm').value.trim() || 'room';
    const count = parseInt(document.getElementById('photoCount').value) || 8;
    const source = document.getElementById('imageSource').value;
    updateStatus('Searching...');
    showProgress(1); 
    try {
        const urls = await fetchImages(source, count, searchTerm);
        photoData = urls.map((url, i) => ({
            id: i, url: url, selection: { type: 'rect', x: 0, y: 0, w: 1, h: 1 }, 
            dismissed: false, imgElement: null, loaded: false, tempPoints: [], dragPoints: [], width: 0, height: 0
        }));
        let loaded = 0;
        for (let i = 0; i < photoData.length; i++) {
            const img = new Image();
            img.crossOrigin = 'anonymous'; img.src = photoData[i].url;
            await new Promise((resolve) => {
                img.onload = () => {
                    photoData[i].imgElement = img; photoData[i].loaded = true;
                    photoData[i].width = img.naturalWidth; photoData[i].height = img.naturalHeight;
                    loaded++; showProgress((loaded / photoData.length) * 100);
                    renderPhotoGrid(); resolve();
                };
                img.onerror = () => resolve();
            });
        }
        saveProgress(); updateGenerateButton(); updateStatus(`Ready`); hideProgress();
    } catch (error) { showError(error.message); hideProgress(); }
}

async function fetchImages(source, count, searchTerm) {
    const urls = [];
    if (source === 'picsum') {
        for (let i = 0; i < count; i++) urls.push(`https://picsum.photos/seed/${searchTerm}${i}${Date.now()}/1280/720`);
    } else {
        const apiKey = document.getElementById('apiKey').value.trim();
        const apiUrl = `https://api.pexels.com/v1/search?query=${encodeURIComponent(searchTerm)}&per_page=${count}`;
        let data;
        try {
            const res = await fetch(apiUrl, { headers: { 'Authorization': apiKey } });
            data = await res.json();
        } catch (e) {
            const res = await fetch(`https://api.allorigins.win/get?url=${encodeURIComponent(apiUrl)}`);
            const proxyData = await res.json();
            data = JSON.parse(proxyData.contents);
        }
        if (data.photos) data.photos.forEach(p => urls.push(p.src.large2x || p.src.large));
    }
    return urls;
}

async function loadVideo(urlOverride) {
    let url = urlOverride || document.getElementById('videoUrl').value.trim();
    if (!url) return;
    updateStatus('Loading video...');
    if (url.includes('youtube.com/') || url.includes('youtu.be/')) {
        try {
            const res = await fetch(`/download-yt?url=${encodeURIComponent(url)}`);
            const result = await res.json();
            if (result.localUrl) {
                url = result.localUrl;
                document.getElementById('videoUrl').value = url;
                const sourceSelect = document.getElementById('videoSource');
                if (sourceSelect) { sourceSelect.value = 'file'; sourceSelect.dispatchEvent(new Event('change')); }
            }
        } catch (e) { return showError('yt-dlp failed'); }
    }
    if (videoElement) { videoElement.pause(); videoElement.src = ''; }
    videoElement = document.createElement('video');
    videoElement.crossOrigin = 'anonymous'; videoElement.loop = true; videoElement.muted = true; videoElement.playsInline = true;
    videoElement.oncanplay = () => { showSuccess('Video ready'); saveProgress(); updateGenerateButton(); };
    videoElement.src = url; videoElement.load();
}

function renderPhotoGrid() {
    const activePhotos = photoData.filter(p => !p.dismissed);
    if (activePhotos.length === 0) {
        photoGrid.innerHTML = '<div style="color: #666; text-align: center; padding: 40px; grid-column: 1/-1;">Download photos to begin</div>';
        return;
    }
    
    photoGrid.innerHTML = '';
    photoData.forEach((photo, i) => {
        if (photo.dismissed) return;
        const card = document.createElement('div');
        card.className = 'photo-card';
        card.id = `card-${i}`;
        
        const img = document.createElement('img'); 
        img.src = photo.url; 
        img.draggable = false; 
        card.appendChild(img);
        
        const canvas = document.createElement('canvas'); 
        canvas.className = 'card-canvas'; 
        canvas.id = `canvas-${i}`;
        card.appendChild(canvas);
        
        const num = document.createElement('div'); 
        num.className = 'photo-number'; 
        num.textContent = (i + 1); 
        card.appendChild(num);
        
        if (photo.width > 0) {
            const res = document.createElement('div'); 
            res.className = 'res-badge'; 
            res.textContent = `${photo.width}x${photo.height}`; 
            card.appendChild(res);
        }
        
        const tools = document.createElement('div'); 
        tools.className = 'card-tools';
        const fullBtn = document.createElement('button'); fullBtn.className = 'tool-btn'; fullBtn.textContent = 'Full';
        fullBtn.onclick = (e) => { e.stopPropagation(); setPhotoToFull(i); };
        const dismiss = document.createElement('button'); dismiss.className = 'tool-btn danger'; dismiss.textContent = '×';
        dismiss.onclick = (e) => { e.stopPropagation(); dismissPhoto(i); };
        tools.appendChild(fullBtn); tools.appendChild(dismiss); card.appendChild(tools);
        
        canvas.onmousedown = (e) => handleMouseDown(e, i, canvas);
        canvas.onmousemove = (e) => handleMouseMove(e, i, canvas);
        
        photoGrid.appendChild(card);
        
        setTimeout(() => {
            canvas.width = canvas.clientWidth;
            canvas.height = canvas.clientHeight;
            drawCardCanvas(i, canvas);
        }, 0);
    });
}

function handleMouseDown(e, index, canvas) {
    const rect = canvas.getBoundingClientRect();
    activeCanvasIndex = index;
    dragStartPos = { 
        x: (e.clientX - rect.left) / rect.width, 
        y: (e.clientY - rect.top) / rect.height 
    };
    isRealDragging = false;
    photoData[index].dragPoints = [dragStartPos];
}

function handleMouseMove(e, index, canvas) {
    if (activeCanvasIndex !== index) return;
    
    const rect = canvas.getBoundingClientRect();
    const currentPos = { 
        x: (e.clientX - rect.left) / rect.width, 
        y: (e.clientY - rect.top) / rect.height 
    };
    
    const dist = Math.hypot(currentPos.x - dragStartPos.x, currentPos.y - dragStartPos.y);
    
    const photo = photoData[index];
    const hasExistingPoints = photo.tempPoints && photo.tempPoints.length > 0;

    // Threshold to switch to drag mode (Only if not already placing points)
    if (!isRealDragging && dist > 0.02 && !hasExistingPoints) {
        isRealDragging = true;
    }
    
    if (isRealDragging) {
        photoData[index].dragPoints = [dragStartPos, currentPos];
    }
    
    drawCardCanvas(index, canvas);
}

function completeDragSelection(index) {
    const pts = photoData[index].dragPoints;
    if (pts && pts.length >= 2) {
        photoData[index].selection = {
            type: 'rect', 
            x: Math.min(pts[0].x, pts[1].x), 
            y: Math.min(pts[0].y, pts[1].y),
            w: Math.abs(pts[1].x - pts[0].x), 
            h: Math.abs(pts[1].y - pts[0].y)
        };
    }
    photoData[index].dragPoints = [];
    photoData[index].tempPoints = [];
    saveProgress();
    refreshCardCanvas(index);
    updateGenerateButton();
}

function handlePointClick(index) {
    const photo = photoData[index];
    if (!photo.tempPoints) photo.tempPoints = [];
    
    photo.tempPoints.push(dragStartPos);
    
    if (photo.tempPoints.length === 1) photo.selection = null;

    if (photo.tempPoints.length === 4) {
        photo.selection = { type: 'poly', points: [...photo.tempPoints] };
        photo.tempPoints = [];
        saveProgress();
    }
    
    refreshCardCanvas(index);
    updateGenerateButton();
}

function refreshCardCanvas(index) {
    const canvas = document.getElementById(`canvas-${index}`);
    if (canvas) drawCardCanvas(index, canvas);
}

function drawCardCanvas(index, canvas) {
    const ctx = canvas.getContext('2d');
    const w = canvas.width, h = canvas.height;
    const photo = photoData[index];
    ctx.clearRect(0, 0, w, h);
    
    const drawSelection = (sel, color, alpha, isStriped) => {
        ctx.strokeStyle = color; ctx.lineWidth = 3;
        if (isStriped) ctx.setLineDash([10, 5]); else ctx.setLineDash([]);
        ctx.beginPath();
        if (sel.type === 'rect') ctx.rect(sel.x * w, sel.y * h, sel.w * w, sel.h * h);
        else { sel.points.forEach((p, i) => i === 0 ? ctx.moveTo(p.x * w, p.y * h) : ctx.lineTo(p.x * w, p.y * h)); ctx.closePath(); }
        ctx.stroke(); ctx.fillStyle = `rgba(${alpha})`; ctx.fill();
    };

    if (photo.selection) drawSelection(photo.selection, '#00ff88', '0, 255, 136, 0.1', photo.selection.type === 'rect');

    if (isRealDragging && activeCanvasIndex === index && photo.dragPoints?.length === 2) {
        const pts = photo.dragPoints;
        const rect = { type: 'rect', x: Math.min(pts[0].x, pts[1].x), y: Math.min(pts[0].y, pts[1].y), w: Math.abs(pts[1].x - pts[0].x), h: Math.abs(pts[1].y - pts[0].y) };
        drawSelection(rect, '#ff4444', '255, 68, 68, 0.2', true);
    } else if (photo.tempPoints?.length > 0) {
        ctx.setLineDash([]);
        photo.tempPoints.forEach((p, idx) => {
            ctx.beginPath(); ctx.arc(p.x * w, p.y * h, 5, 0, Math.PI * 2); ctx.fillStyle = '#ff4444'; ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke();
            if (idx > 0) {
                ctx.beginPath(); ctx.moveTo(photo.tempPoints[idx-1].x * w, photo.tempPoints[idx-1].y * h); ctx.lineTo(p.x * w, p.y * h);
                ctx.strokeStyle = '#ff4444'; ctx.setLineDash([5, 5]); ctx.stroke();
            }
        });
    }
}

function generatePreview() {
    previewCanvas.width = exportResolution.width; previewCanvas.height = exportResolution.height;
    isPlaying = true; previewStartTime = performance.now();
    previewModal.classList.add('active');
    runPreviewLoop();
}

function runPreviewLoop() {
    if (!isPlaying || !previewModal.classList.contains('active')) return;
    const activePhotos = photoData.filter(p => !p.dismissed);
    const transDur = (parseFloat(document.getElementById('zoomDuration').value) || 3) * 1000;
    const elapsed = (performance.now() - previewStartTime) * previewSpeed;
    const totalDur = activePhotos.length * transDur + START_DELAY;
    const currentTotalTime = elapsed % totalDur;
    let index, progress;
    if (currentTotalTime < START_DELAY) { index = 0; progress = 0; } 
    else { const zoomTime = currentTotalTime - START_DELAY; index = Math.floor(zoomTime / transDur) % activePhotos.length; progress = (zoomTime % transDur) / transDur; }
    const slider = document.getElementById('timelineSlider');
    if (slider) slider.value = (currentTotalTime / totalDur) * 1000;
    renderZoomFrame(index, progress, activePhotos);
    animationFrame = requestAnimationFrame(runPreviewLoop);
}

function handleTimelineSeek(e) {
    const activePhotos = photoData.filter(p => !p.dismissed);
    if (activePhotos.length === 0) return;
    const val = parseFloat(e.target.value);
    const totalTransitions = activePhotos.length;
    const transDur = (parseFloat(document.getElementById('zoomDuration').value) || 3) * 1000;
    const totalDur = totalTransitions * transDur + START_DELAY;
    const currentTotalTime = (val / 1000) * totalDur;
    let index, progress;
    if (currentTotalTime < START_DELAY) { index = 0; progress = 0; }
    else { const zoomTime = currentTotalTime - START_DELAY; index = Math.floor(zoomTime / transDur); progress = (zoomTime % transDur) / transDur; }
    previewStartTime = performance.now() - (currentTotalTime / previewSpeed);
    renderZoomFrame(index, progress, activePhotos);
}

function renderZoomFrame(index, progress, activePhotos) {
    const ctx = previewCanvas.getContext('2d');
    const w = previewCanvas.width, h = previewCanvas.height;
    const t = (t => t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2)(progress);
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
    const photo = activePhotos[index];
    const sel = getBounds(photo.selection);
    
    // View window in 0-1 units
    const viewX = sel.x * (1 - t), viewY = sel.y * (1 - t), viewW = sel.w + (1 - sel.w) * t, viewH = sel.h + (1 - sel.h) * t;
    
    // Proportional scale factor
    const canvasAspect = w / h;
    const viewAspect = viewW / viewH;
    const scale = (viewAspect > canvasAspect) ? 1 / viewW : (1 / viewH) / canvasAspect;

    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.scale(scale * w, scale * w);
    ctx.translate(-(viewX + viewW/2), -(viewY + viewH/2));
    
    drawRecursiveLayers(ctx, index, activePhotos, 1, 1);
    ctx.restore();
}

function getBounds(sel) {
    if (!sel) return { x: 0, y: 0, w: 1, h: 1 };
    if (sel.type === 'rect') return sel;
    const minX = Math.min(...sel.points.map(p => p.x)), maxX = Math.max(...sel.points.map(p => p.x));
    const minY = Math.min(...sel.points.map(p => p.y)), maxY = Math.max(...sel.points.map(p => p.y));
    return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

function drawRecursiveLayers(ctx, index, activePhotos, w, h) {
    const photo = activePhotos[index];
    if (!photo.imgElement) return;
    ctx.drawImage(photo.imgElement, 0, 0, w, h);
    const sel = photo.selection;
    if (!sel) return;
    ctx.save();
    ctx.beginPath();
    if (sel.type === 'poly') { sel.points.forEach((p, i) => i === 0 ? ctx.moveTo(p.x * w, p.y * h) : ctx.lineTo(p.x * w, p.y * h)); }
    else { ctx.rect(sel.x * w, sel.y * h, sel.w * w, sel.h * h); }
    ctx.closePath(); ctx.clip();
    const bounds = getBounds(sel);
    ctx.translate(bounds.x * w, bounds.y * h);
    ctx.scale(bounds.w, bounds.h);
    if (index === 0) { if (videoElement && videoElement.readyState >= 2) ctx.drawImage(videoElement, 0, 0, w, h); }
    else { drawRecursiveLayers(ctx, index - 1, activePhotos, w, h); }
    ctx.restore();
}

function stopPreview() {
    isPlaying = false; document.getElementById('playPauseBtn').textContent = '▶ Play';
    if (animationFrame) cancelAnimationFrame(animationFrame);
    const slider = document.getElementById('timelineSlider');
    if (slider) slider.value = 0;
    const activePhotos = photoData.filter(p => !p.dismissed);
    if (activePhotos.length > 0) { previewStartTime = performance.now(); renderZoomFrame(0, 0, activePhotos); }
}

function togglePlayPause() {
    isPlaying = !isPlaying;
    document.getElementById('playPauseBtn').textContent = isPlaying ? '⏸ Pause' : '▶ Play';
    if (isPlaying) { 
        const slider = document.getElementById('timelineSlider');
        const activePhotos = photoData.filter(p => !p.dismissed);
        const transDur = (parseFloat(document.getElementById('zoomDuration').value) || 3) * 1000;
        const totalDur = activePhotos.length * transDur + START_DELAY;
        previewStartTime = performance.now() - ((parseFloat(slider.value) / 1000) * totalDur / previewSpeed);
        runPreviewLoop(); 
    }
}

function handleSpeedChange(e) { previewSpeed = parseFloat(e.target.value); document.getElementById('speedLabel').textContent = previewSpeed + 'x'; }
function closePreview() { isPlaying = false; if (animationFrame) cancelAnimationFrame(animationFrame); document.getElementById('previewModal').classList.remove('active'); updateStatus('Preview Closed'); }

async function exportVideo() {
    const btn = document.getElementById('exportBtn');
    if (!btn) return;
    btn.disabled = true; btn.textContent = 'Preparing...';
    try {
        if (!ffmpegLoaded) {
            const ffmpegLib = window.FFmpegWasm || window.FFmpeg;
            if (!ffmpegLib) throw new Error('FFmpeg library not found');
            const FFmpegClass = ffmpegLib.FFmpeg || ffmpegLib;
            ffmpeg = new FFmpegClass();
            await ffmpeg.load({ coreURL: 'https://unpkg.com/@ffmpeg/core@0.12.6/dist/umd/ffmpeg-core.js', wasmURL: 'https://unpkg.com/@ffmpeg/core@0.12.6/dist/umd/ffmpeg-core.wasm' });
            ffmpegLoaded = true;
        }
        const activePhotos = photoData.filter(p => !p.dismissed);
        const transDur = parseFloat(document.getElementById('zoomDuration').value) || 3;
        const fps = 30;
        const framesPerTrans = Math.floor(transDur * fps);
        const totalFrames = activePhotos.length * framesPerTrans;
        for (let i = 0; i < totalFrames; i++) {
            renderZoomFrame(Math.floor(i / framesPerTrans), (i % framesPerTrans) / framesPerTrans, activePhotos);
            const blob = await new Promise(r => previewCanvas.toBlob(r, 'image/png'));
            await ffmpeg.writeFile(`f${i}.png`, new Uint8Array(await blob.arrayBuffer()));
            btn.textContent = `Rendering ${i + 1}/${totalFrames}...`;
        }
        btn.textContent = 'Encoding WebM...';
        await ffmpeg.exec(['-framerate', String(fps), '-i', 'f%d.png', '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuv420p', '-crf', '30', '-b:v', '0', 'out.webm']);
        const data = await ffmpeg.readFile('out.webm');
        const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data.buffer], { type: 'video/webm' })); a.download = 'zoomer-outer.webm'; a.click();
        showSuccess('Exported!');
    } catch (e) { 
        console.error(e);
        showError('Export failed: ' + e.message); 
    }
    btn.textContent = '⬇ Export WebM'; btn.disabled = false;
}

function setPhotoToFull(i) { photoData[i].selection = { type: 'rect', x: 0, y: 0, w: 1, h: 1 }; photoData[i].tempPoints = []; photoData[i].dragPoints = []; saveProgress(); refreshCardCanvas(i); }
function dismissPhoto(i) { photoData[i].dismissed = true; saveProgress(); renderPhotoGrid(); updateGenerateButton(); }
function setAllPhotosToFull() { photoData.forEach(p => { p.selection = { type: 'rect', x: 0, y: 0, w: 1, h: 1 }; p.tempPoints = []; p.dragPoints = []; }); saveProgress(); renderPhotoGrid(); }
function clearAll() { photoData = []; localStorage.removeItem('zoomer_progress'); if (videoElement) { videoElement.pause(); videoElement = null; } renderPhotoGrid(); }
function updateGenerateButton() {
    const active = photoData.filter(p => !p.dismissed);
    // Button enables if we have at least 2 photos, each has a selection, and a video is loaded
    const allHaveSelection = active.length >= 2 && active.every(p => p.selection !== null);
    const videoReady = videoElement !== null;
    
    const btn = document.getElementById('generateBtn');
    if (btn) btn.disabled = !(allHaveSelection && videoReady);
}

function showProgress(p) { const f = document.getElementById('downloadProgressFill'); if (f) { f.parentElement.style.display = 'block'; f.style.width = p + '%'; } }
function hideProgress() { const c = document.getElementById('downloadProgress'); if (c) c.style.display = 'none'; }
function updateStatus(m) { document.getElementById('status').textContent = m; }
function showError(m) { const e = document.getElementById('error'); e.textContent = m; setTimeout(() => e.textContent = '', 5000); }
function showSuccess(m) { const s = document.getElementById('success'); s.textContent = m; setTimeout(() => s.textContent = '', 5000); }
