'use strict';
self.onmessage = async ({ data: bitmap }) => {
    try {
        const canvas = new OffscreenCanvas(bitmap.width,bitmap.height);
        canvas.getContext('2d',{alpha:false}).drawImage(bitmap,0,0);
        const blob = await canvas.convertToBlob({type:'image/jpeg',quality:.72});
        self.postMessage(blob);
    } catch { self.postMessage(null); }
    finally { bitmap.close(); }
};
