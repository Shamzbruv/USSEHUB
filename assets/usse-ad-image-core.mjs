import {validateMarketImage,secureUrl} from './usse-marketplace-core.mjs';
export const AD_IMAGE_BUCKET='ad-image-preparations';
export async function validateAdImage(file,decode=createImageBitmap){
    const type=await validateMarketImage(file);
    const image=await decode(file);
    try{if(image.width<300 || image.height<300 || image.width>10000 || image.height>10000 || image.width*image.height>40000000)throw new Error('Use an image at least 300 × 300 pixels and no larger than 40 megapixels (10,000 pixels per side).');}
    finally{image.close?.();}
    return type;
}
export function adImageCopy(form){
    const headline=String(form.headline || '').trim(),body_text=String(form.body_text || '').trim(),cta_url=secureUrl(form.cta_url);
    if(headline.length<3 || headline.length>150 || body_text.length<3 || body_text.length>1000)throw new Error('Add a headline and short description within the displayed limits.');
    if(!cta_url || !cta_url.startsWith('https://'))throw new Error('Use a valid HTTPS destination.');
    return {headline,body_text,cta_url};
}
