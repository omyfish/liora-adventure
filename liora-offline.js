/* Run once before Godot starts, and never force a reload or reset a save. */
(() => {
  const status = document.getElementById('offline-status');
  const progress = document.getElementById('status-progress');
  const say = text => { if (status?.isConnected) status.textContent = text; };
  if (!('serviceWorker' in navigator) || !('caches' in window) || !window.isSecureContext) {
    window.lioraOfflineReady = Promise.resolve(false); return;
  }
  // A failed or unavailable offline download never prevents ordinary online play.
  window.lioraOfflineReady = (async()=>{
    say('Checking offline play…');
    try {
      await navigator.serviceWorker.register('./liora-offline-worker.js',{scope:'./',updateViaCache:'none'});
      const registration = await navigator.serviceWorker.ready;
      const worker = registration.active;
      const ready=await new Promise(resolve=>{
        const channel=new MessageChannel();
        let timer;
        const finish = result => {clearTimeout(timer);channel.port1.close();resolve(result);};
        const deadline = () => {clearTimeout(timer);timer=setTimeout(()=>finish(false),45000);};
        deadline();
        channel.port1.onmessage=event=>{
          const data=event.data;
          if(data.type==='progress'){
            deadline();
            say('Getting the adventure ready for offline play… '+Math.round(data.done*100/data.total)+'%');
            if(progress?.isConnected){progress.max=data.total;progress.value=data.done;}
          }else if(data.type==='ready') finish(true);
          else if(data.type==='error'){console.warn('Offline setup:',data.message);finish(false);}
        };
        worker.postMessage({type:'prepare-offline'},[channel.port2]);
      });
      say(ready?'Ready to play offline':'Offline download incomplete. You can still play online.');
      window.lioraOfflineAvailable=ready;
      return ready;
    }catch(error){console.warn('Offline setup:',error);say('Offline setup unavailable. Starting online…');return false;}
  })();
})();
