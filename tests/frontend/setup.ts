import '@testing-library/jest-dom/vitest';
import {vi} from 'vitest';
Object.defineProperty(window,'matchMedia',{writable:true,value:()=>({matches:false,addEventListener:()=>{},removeEventListener:()=>{}})});
window.HTMLElement.prototype.scrollIntoView=vi.fn();

// jsdom has no canvas; semantic checks exclude rendered color contrast.
HTMLCanvasElement.prototype.getContext=(()=>null) as typeof HTMLCanvasElement.prototype.getContext;
