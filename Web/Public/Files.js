export function choose(accept, multiple, receive, show) {
  const picker=document.createElement("input");
  picker.type="file";
  picker.accept=accept;
  picker.multiple=multiple;
  picker.onchange=async()=>{
    if (!picker.files.length) return;
    try { await receive(multiple ? [...picker.files] : picker.files[0]); }
    catch (e) { show(e.message || "Could not read the file"); }
  };
  picker.click();
}

export function download(name, data) {
  const link=document.createElement("a");
  link.download=name;
  link.href=URL.createObjectURL(data instanceof Blob ? data : new Blob([data],{type:"text/plain"}));
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),60000);
}

export function field(parent, label, value, limit, changed) {
  const input=document.createElement("input");
  input.type="text";
  input.maxLength=limit;
  input.placeholder=label;
  input.setAttribute("aria-label",label);
  input.value=value;
  input.oninput=()=>changed(input.value);
  input.onfocus=()=>input.select();
  parent.append(input);
  return input;
}
