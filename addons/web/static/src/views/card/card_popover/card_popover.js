import { exprToBoolean } from "@web/core/utils/strings";
import { createElement, parseXML } from "@web/core/utils/xml";
import { useService } from "@web/core/utils/hooks";
import { Card } from "@web/views/card/card";
import { CARD_ATTRIBUTE } from "@web/views/card/card_arch_parser";
import { CardRenderer } from "@web/views/card/card_renderer";
import { useViewButtons } from "@web/views/view_button/view_button_hook";

import { Component, onWillStart } from "@odoo/owl";

export const BODY_ATTRIBUTE = "popover-body";
export const FOOTER_ATTRIBUTE = "popover-footer";
export const HEADER_ATTRIBUTE = "popover-header";

export class CardPopoverRenderer extends CardRenderer {
    static template = "web.CardPopoverRenderer";
    static BODY_ATTRIBUTE = BODY_ATTRIBUTE;
    static FOOTER_ATTRIBUTE = FOOTER_ATTRIBUTE;
    static HEADER_ATTRIBUTE = HEADER_ATTRIBUTE;
}

class CardPopoverCard extends Card {
    static components = { ...Card.components, CardRenderer: CardPopoverRenderer };
    static props = [...Card.props, "afterButtonClicked"];

    setup() {
        super.setup();
        useViewButtons(this.rootRef, {
            reload: () => this.props.afterButtonClicked(),
        });
    }

    get rendererProps() {
        return {
            ...super.rendererProps,
            slots: this.props.slots, // propagate defaultFooter slot
        };
    }
}

/**
 * Base component for the popovers used by views (calendar, gantt, map, ...)
 * to display a record as a "card" in a popover. Concrete popovers extend
 * this component and implement/override its `popover`, `fields`, `resModel`,
 * `readonly` and `getDefaultPopoverBody` members according to the shape of
 * their own view model.
 */
export class CardPopover extends Component {
    static template = "web.CardPopover";
    static components = { CardPopoverCard };
    static props = ["model", "close", "context?", "reloadOnClose?", "openRecord?"];
    static defaultProps = {
        context: {},
        reloadOnClose: () => {},
        openRecord: () => {},
    };

    setup() {
        this.viewService = useService("view");

        onWillStart(async () => {
            const { xmlDoc, fields, displayDefaultFooter } = await buildCardPopover({
                popover: this.popover,
                fields: this.fields,
                resModel: this.resModel,
                context: this.props.context,
                viewService: this.viewService,
                getDefaultBody: () => this.getDefaultPopoverBody(),
                getDefaultHeader: () => this.getDefaultPopoverHeader(),
            });
            this.cardXmlDoc = xmlDoc;
            this.cardFields = fields;
            this.displayDefaultFooter = displayDefaultFooter;
        });
    }

    get resId() {
        return this.props.resId;
    }

    get closeButtonClass() {
        return "";
    }

    get rootClass() {
        throw new Error("rootClass() must be implemented");
    }

    get popover() {
        throw new Error("popover() must be implemented");
    }

    get fields() {
        throw new Error("fields() must be implemented");
    }

    get resModel() {
        throw new Error("resModel() must be implemented");
    }

    get readonly() {
        throw new Error("readonly() must be implemented");
    }

    getDefaultPopoverBody() {
        throw new Error("getDefaultPopoverBody() must be implemented");
    }

    getDefaultPopoverHeader() {
        return defaultPopoverHeader();
    }

    get cardProps() {
        return {
            card: this.cardXmlDoc,
            context: this.props.context,
            fields: this.cardFields,
            resModel: this.resModel,
            resId: this.resId,
            readonly: this.readonly,
            afterButtonClicked: () => {
                this.props.reloadOnClose();
                this.props.close();
            },
            hooks: {
                onRecordSaved: this.props.reloadOnClose,
            },
        };
    }
}

function defaultPopoverHeader() {
    return parseXML(`<t t-name="${HEADER_ATTRIBUTE}"><field name="display_name"/></t>`);
}

/**
 * Builds the "card" view arch used to render a CardPopoverCard, merging the
 * templates/fields declared inline in a `<popover>` arch node with those of
 * an optional `card_id` view, and falling back on view-specific default
 * header/body templates when nothing was provided.
 *
 * @param {Object} params
 * @param {{cardId: number|false, fields: string[], templates: Record<string, Element>}} params.popover
 * @param {Object} params.fields
 * @param {string} params.resModel
 * @param {Object} [params.context]
 * @param {Object} params.viewService
 * @param {() => Element} params.getDefaultBody
 * @param {() => Element|void} [params.getDefaultHeader]
 * @returns {Promise<{xmlDoc: Element, fields: Object, displayDefaultFooter: boolean}>}
 */
export async function buildCardPopover({
    popover,
    fields,
    resModel,
    context,
    viewService,
    getDefaultBody,
    getDefaultHeader = defaultPopoverHeader,
}) {
    const templates = { ...popover.templates };
    let allFields = fields;
    const fieldNames = new Set(popover.fields);

    const cardId = popover.cardId;
    if (cardId && !(BODY_ATTRIBUTE in templates)) {
        const { fields: cardFields, views } = await viewService.loadViews({
            resModel,
            views: [[cardId, "card"]],
            context,
        });
        allFields = { ...allFields, ...cardFields };
        const fetchedDoc = parseXML(views.card.arch);
        for (const child of fetchedDoc.children) {
            if (child.tagName === "templates") {
                for (const templateChild of child.children) {
                    const tName = templateChild.getAttribute("t-name");
                    if (tName && !(tName in templates)) {
                        templates[tName] = templateChild;
                    }
                }
            } else if (child.tagName === "field") {
                fieldNames.add(child.getAttribute("name"));
            }
        }
    }

    if (BODY_ATTRIBUTE in templates) {
        // the Card component expects the main template to be named "card"
        const bodyTemplate = templates[BODY_ATTRIBUTE];
        bodyTemplate.setAttribute("t-name", CARD_ATTRIBUTE);
        templates[CARD_ATTRIBUTE] = bodyTemplate;
        delete templates[BODY_ATTRIBUTE];
    }

    // generate default templates if not provided
    if (!templates[CARD_ATTRIBUTE]) {
        templates[CARD_ATTRIBUTE] = getDefaultBody();
        if (!templates[HEADER_ATTRIBUTE]) {
            const header = getDefaultHeader();
            if (header) {
                templates[HEADER_ATTRIBUTE] = header;
            }
        }
    }

    // default footer
    const footer = templates[FOOTER_ATTRIBUTE];
    const displayDefaultFooter =
        !footer || // display default if no footer provided
        // or if attribute replace="0" has been set on the footer template
        (footer.hasAttribute("replace") && !exprToBoolean(footer.getAttribute("replace")));

    // generate a "card" view arch
    const cardXmlDoc = createElement("card");
    const templatesNode = createElement("templates");
    for (const fieldName of fieldNames) {
        templatesNode.appendChild(createElement("field", { name: fieldName }));
    }
    for (const template in templates) {
        templatesNode.appendChild(templates[template]);
    }
    cardXmlDoc.appendChild(templatesNode);
    return { xmlDoc: cardXmlDoc, fields: allFields, displayDefaultFooter };
}
