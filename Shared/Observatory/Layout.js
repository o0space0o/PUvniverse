// During capture the stage has a fixed 16:9 layout. Only its on-screen
// preview scales, so hit targets and particles share one coordinate system.
let stage;

// Shrink before growing so a portrait-to-landscape change never creates
// a temporary canvas with the longest dimension of each orientation.
export function resizeCanvas(canvas, width, height) {
  if (canvas.height > height) canvas.height = height;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
}

export function frameStage(main, recording, touring = false) {
  // Keep the guide and the controls it describes together in narrow windows.
  const fit = touring && !recording && (innerWidth < 960 || innerHeight < 640);
  main.classList.toggle("recording", recording);
  main.classList.toggle("fit-guide", fit);
  if (fit) {
    const scale = Math.min(innerWidth / 960, innerHeight / 640);
    main.style.setProperty("--guide-width", Math.round(innerWidth / scale)+"px");
    main.style.setProperty("--guide-height", Math.round(innerHeight / scale)+"px");
  } else {
    main.style.removeProperty("--guide-width");
    main.style.removeProperty("--guide-height");
  }
  if (!recording && !fit) {
    main.style.removeProperty("--preview-scale");
    stage = null;
    return;
  }
  const scale = Math.min(innerWidth / main.offsetWidth, innerHeight / main.offsetHeight);
  main.style.setProperty("--preview-scale", scale);
  const {left, top} = main.getBoundingClientRect();
  stage = {left, top, scale};
}

export function bounds(element) {
  const box = element.getBoundingClientRect();
  if (!stage) {
    // All the shader passes use coordinates relative to the complete sky.
    const {scrollLeft:x,scrollTop:y}=document.body;
    return x || y ? new DOMRect(box.x+x,box.y+y,box.width,box.height) : box;
  }
  return new DOMRect((box.left-stage.left)/stage.scale, (box.top-stage.top)/stage.scale,
    box.width/stage.scale, box.height/stage.scale);
}
