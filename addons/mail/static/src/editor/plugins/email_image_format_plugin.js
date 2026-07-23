import { Plugin } from "@html_editor/plugin";
import { childNodes, selectElements } from "@html_editor/utils/dom_traversal";
import { getImageSrc } from "@html_editor/utils/image";
import { loadImage, loadImageInfo } from "@html_editor/utils/image_processing";
import { parseCssValue } from "@mail/convert_inline/css_parsers";
import { registry } from "@web/core/registry";
import { generateHTMLId } from "@web/core/utils/strings";

const SVG_MIMETYPE = "image/svg+xml";
const WEBP_MIMETYPE = "image/webp";

// TODO EGGMAIL: what's done in this file is very dubious and does not seem to work
// we create attachments in the wrong format, we don't actually handle all base64 data
// we only process non-svg files, ...
// what we need to do in this plugin:
// - ensure there is NO base64 url in this file anymore
// - convert webp to png using default editor functions as this is pretty straightforward
// what we do NOT need to do in this plugin => convert_inline:
// - convert svg element to img element
// - convert img svg to img png
// - avoid creating a billion attachments (eg at each convert_inline)
// - background-image "filter" are annoying (avoid creating a billion attachments)
// strategy: give the editor control over the converter
// allow to apply the measuring phase of the converter and expose its shared functions
// allow this plugin access to the converter through the config
// resolve all issues in this plugin by adding a data attribute (data-email-image-src)
// whenever an image or background is modified,
// -> do nothing
// -> wait for savePendingImages stuff => call to sanitizeImages
// -> for each illegal image, identify the "conversion" arguments
// -> search the cache for these "conversion" arguments -> use existing attachment
// -> // TODO EGGMAIL: identify what is an "optimized image"
// -> create attachment for a specific configuration (svg, background with filter, ...)

// API
/**
 * main entry: sanitizeImages
 * - find all svg elements => drawImage PNG => create attachment from image data (data-email-image-src)
 * - find all image with base64 src => create attachment as is (keep format)
 * - find all image with svg file => drawImage PNG => create attachment from image data (data-email-image-src)
 * - find all image with webp file => convert to png, create attachment (data-email-image-src)
 * need: drawImage process (measuring width)
 * webp to png process
 * createAttachment process
 * handle background image gradient => re-generate an image with the gradient included in the image, + formatting if necessary
 * search for filters => re-generate an image with the filter included in the image, ignore the filter (will often not be a file anyway)
 */

/**
 * TODO EGGMAIL:
 * Argument to be made that this should still be done during convert_inline, as
 * we want to keep the original file format in the body_html? But there should
 * be the system with data-original-src to continue using that, so:
 * - verify that all conversions happening here are using that feature
 * - if not (eg for svg which are not attachments), move the logic to convert_inline?
 * - or we don't care about that and keep things as is
 */
export class EmailImageFormatPlugin extends Plugin {
    static id = "emailImageFormat";
    static dependencies = ["imagePostProcess", "imageSave"];
    static shared = ["sanitizeImages"];
    static defaultConfig = {
        // TODO EGGMAIL: if transparency usage can be detected, prefer JPEG over PNG
        // currently there is no transparency detection logic, so PNG is used by default.
        // PNG is the default image format to preserve transparency.
        defaultImageMimetype: "image/png",
    };
    resources = {
        before_clean_for_save_with_pending_images_handlers: this.setImageIdentity.bind(this),
        system_attributes: ["data-oe-nodeid"],
    };

    setup() {
        this.elToNodeid = new WeakMap();
    }

    setImageIdentity() {
        this.nodeidMap = new Map();
        const generateNodeId = (el) => {
            const nodeid = generateHTMLId();
            el.dataset.oeNodeid = nodeid;
            this.nodeidMap.set(nodeid, {
                sourceEl: el,
                measureEl: undefined,
            });
        };
        this.forEachSvg(generateNodeId, this.editable);
        this.forEachImg(generateHTMLId, this.editable);
        this.forEachBackgroundImg(generateHTMLId, this.editable);
    }

    cleanupImageIdentity(editable) {
        for (const el of selectElements(editable, "[data-oe-nodeid]")) {
            delete el.dataset.oeNodeid;
        }
    }

    setupReferenceClone(editable) {
        const clone = editable.cloneNode(true);
        const setMeasureEl = (el) => (this.nodeidMap.get(el.dataset.oeNodeid).measureEl = el);
        this.forEachSvg(setMeasureEl, clone);
        this.forEachImg(setMeasureEl, clone);
        this.forEachBackgroundImg(setMeasureEl, clone);
        const cloneFragment = this.document.createDocumentFragment();
        cloneFragment.replaceChildren(...childNodes(clone));
        this.converterPromise = this.config.measureReference(cloneFragment);
    }

    /**
     * Ensure that every restricted image/background-image format (SVG/WEBP) is
     * converted to a mail-supported equivalent (PNG).
     * TODO EGGMAIL: should we use the operation plugin in the builder?
     */
    async sanitizeImages(editable) {
        this.setupReferenceClone(editable);
        this.savePendingImagesPromise = Promise.all(
            this.trigger("on_save_pending_images_handlers", editable)
        );

        const promises = [];
        promises.push(...this.forEachSvg((svg) => this.sanitizeSvg(svg), editable));
        promises.push(...this.forEachImg((img) => this.sanitizeImage(img), editable));
        promises.push(...this.forEachBackgroundImg((el) => this.sanitizeImage(el), editable));

        // Cleanup data-oe-nodeid from the editable and the clone to save
        this.cleanupImageIdentity(editable);
        this.cleanupImageIdentity(this.editable);

        // TODO EGGMAIL: handle promise failures, should we accept them and ignore and continue?
        await Promise.allSettled(promises);
    }

    async convertImgToImageData(img, width, height) {
        if (!img.complete) {
            await new Promise((resolve, reject) => {
                img.onload = resolve;
                img.onerror = reject;
            });
        }
        await img.decode();

        // Draw image
        const canvas = this.document.createElement("canvas");
        canvas.height = height;
        canvas.width = width;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, width, height);

        // Export PNG imageData
        return canvas.toDataURL("image/png");
    }

    async convertSvgToImageData(svg, width, height) {
        // Convert svg to image
        const svgString = new XMLSerializer().serializeToString(svg);
        const blob = new Blob([svgString], { type: SVG_MIMETYPE });
        const url = URL.createObjectURL(blob);
        const img = new Image();
        img.src = url;
        const imageData = await this.convertImgToImageData(img, width, height);
        // Cleanup
        URL.revokeObjectURL(url);
        return imageData;
    }

    /**
     * Convert a `<svg>` to `<img>` with a b64 src.
     */
    async sanitizeSvg(el) {
        const noideidData = this.nodeidMap.get(el.dataset.oeNodeid);
        const { sourceEl, measureEl } = noideidData;

        // Use the converter to get the proper image dimensions
        const converter = await this.converterPromise;
        // TODO EGGMAIL: can be incorrect if the svg has padding
        const { width, height } = this.getMeasuredDimensions(measureEl, converter);

        const imageData = await this.convertSvgToImageData(el, width, height);
        const src = await this.convertImageDataToAttachmentSrc(imageData);
        if (!src) {
            return; // TODO EGGMAIL: throw error if no attachment was created?
        }
        el.dataset.emailImageSrc = src;
        sourceEl.dataset.emailImageSrc = src;
    }

    async convertImageDataToAttachmentSrc(imageData) {
        const { resModel, resId } = this.getRecordInfo(this.editable);
        imageData = imageData.substring(imageData.indexOf(",") + 1);
        const attachment = await this.dependencies.imageSave.createAttachment({
            imageData,
            resModel,
            resId,
        });
        if (!attachment) {
            return;
        }
        let src = attachment.image_src;
        if (!attachment.public) {
            let accessToken = attachment.access_token;
            if (!accessToken) {
                [accessToken] = await this.services.orm.call(
                    "ir.attachment",
                    "generate_access_token",
                    [attachment.id]
                );
            }
            src += `?access_token=${encodeURIComponent(accessToken)}`;
        }
        return src;
    }

    getRecordInfo(img) {
        const getClosestSavable = (el) => {
            for (const provider of this.getResource("closest_savable_providers")) {
                const value = provider(el);
                if (value) {
                    return value;
                }
            }
        };
        const editableEl = getClosestSavable(img);
        return this.config.getRecordInfo ? this.config.getRecordInfo(editableEl) : {};
    }

    async sanitizeImage(el) {
        const noideidData = this.nodeidMap.get(el.dataset.oeNodeid);
        const { sourceEl, measureEl } = noideidData;

        await this.savePendingImagesPromise;
        const converter = await this.converterPromise;

        const src = getImageSrc(el)?.trimStart();
        if (!src) {
            return;
        }
        const data = { ...el.dataset, ...(await loadImageInfo(el)) };
        if (!data.mimetypeBeforeConversion || !data.originalSrc) {
            // If the SVG/WEBP data image was not related to an attachment,
            // there is an issue. (retry? crash?)
            return; // TODO EGGMAIL: throw error?
        }
        /**
         * cases:
         * img webp: convert at intrinsic img dimensions to png, create an attachment
         * img svg: use measureEl to determine the img dimensions, convert to png, create an attachment
         * background any format: identify combined gradient and potential filter element, repeat, origin, position, ...
         *  if not relevant, skip allowed formats (not svg or webp)
         *  for invalid formats, gradient, filter: draw the image at intrinsic dimensions with the desired filter (inexact)
         *   => should be intrinsic dimensions, positioned, and filter applied using the border-box of the element, then cut the image around that box => create attachment
         */
        // decompose the following in handling images and backgrounds separately
        const mimetype = data.mimetype || data.formatMimetype || data.mimetypeBeforeConversion;
        if (el.matches("img")) {
            if (mimetype === SVG_MIMETYPE) {
                return this.sanitizeImageSvg(el, sourceEl, measureEl, converter);
            } else if (mimetype === WEBP_MIMETYPE) {
                return this.sanitizeImageWebp(el, sourceEl, data);
            }
        } else {
            // handle background image
        }
    }

    async sanitizeImageSvg(el, sourceEl, measureEl, converter) {
        // TODO EGGMAIL: can be incorrect if the image has padding
        const { width, height } = this.getMeasuredDimensions(measureEl, converter);

        const imageData = await this.convertImgToImageData(el, width, height);
        const src = await this.convertImageDataToAttachmentSrc(imageData);
        if (!src) {
            return; // TODO EGGMAIL: throw error?
        }
        el.dataset.emailImageSrc = src;
        sourceEl.dataset.emailImageSrc = src;
    }

    async sanitizeImageWebp(el, sourceEl, data) {
        const { width, height } = await this.getImageDimensions(data.originalSrc);
        const imageData = await this.convertImgToImageData(el, width, height);
        const src = await this.convertImageDataToAttachmentSrc(imageData);
        if (!src) {
            return;
        }
        el.dataset.emailImageSrc = src;
        sourceEl.dataset.emailImageSrc = src;
    }

    forEachSvg(callback, editable) {
        const promises = [];
        for (const svg of editable.querySelectorAll("svg")) {
            promises.push(callback(svg));
        }
        return promises;
    }

    forEachImg(callback, editable) {
        const promises = [];
        for (const img of editable.querySelectorAll("img")) {
            promises.push(callback(img));
        }
        return promises;
    }

    forEachBackgroundImg(callback, editable) {
        const promises = [];
        for (const el of editable.querySelectorAll(`[style*="background-image"]`)) {
            promises.push(callback(el));
        }
        return promises;
    }

    async getImageDimensions(originalSrc) {
        return loadImage(originalSrc).then((i) => ({
            width: i.naturalWidth,
            height: i.naturalHeight,
        }));
    }

    getMeasuredDimensions(measureEl, converter) {
        const { width, height } = converter.measurementSnapshot.getBoundingClientRect(measureEl);
        const style = converter.measurementSnapshot.getComputedStyle(measureEl);
        const getValue = (name) => parseCssValue(style.getPropertyValue(name)).number ?? 0;
        const horizontalValues = [
            "padding-left",
            "padding-right",
            "border-left-width",
            "border-right-width",
        ];
        const verticalValues = [
            "padding-top",
            "padding-bottom",
            "border-top-width",
            "border-bottom-width",
        ];
        const reduceSum = (accumulator, name) => accumulator + getValue(name);
        const horizontalExtras = horizontalValues.reduce(reduceSum, 0);
        const verticalExtras = verticalValues.reduce(reduceSum, 0);
        return {
            width: width - horizontalExtras,
            height: height - verticalExtras,
        };
    }
}

registry.category("mail-core-plugins").add(EmailImageFormatPlugin.id, EmailImageFormatPlugin);
