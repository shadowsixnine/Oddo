import { _t } from "@web/core/l10n/translation";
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
 * this component: the data that differs from one view to the other (the
 * `<popover>` arch info, the fields, the resModel, ...) is passed in as
 * props, computed by each view's renderer from its own model; only the
 * behavior that truly needs to be specialized (`getDefaultPopoverBody`, ...)
 * is overridden.
 */
export class CardPopover extends Component {
    static template = "web.CardPopover";
    static defaultFooterButtonsTemplate = "web.CardPopover.DefaultFooterButtons";
    static components = { CardPopoverCard };
    static props = [
        "close",
        "popover",
        "fields",
        "resModel",
        "resId",
        "readonly",
        "rootClass",
        "context?",
        "closeButtonClass?",
        "reloadOnClose?",
        "openRecord?",
        "url?",
    ];
    static defaultProps = {
        context: {},
        closeButtonClass: "",
        reloadOnClose: () => {},
        openRecord: () => {},
    };

    setup() {
        this.viewService = useService("view");

        onWillStart(async () => {
            const { xmlDoc, fields, displayDefaultFooter } = await this.buildCardPopover();
            this.cardXmlDoc = xmlDoc;
            this.cardFields = fields;
            this.displayDefaultFooter = displayDefaultFooter;
        });
    }

    getDefaultPopoverBody() {
        throw new Error("getDefaultPopoverBody() must be implemented");
    }

    getDefaultPopoverHeader() {
        return defaultPopoverHeader();
    }

    get openRecordButtonLabel() {
        return this.props.readonly ? _t("View") : _t("Edit");
    }

    async onFooterBtnClicked(callback) {
        await callback();
        this.props.close();
    }

    get cardProps() {
        return {
            card: this.cardXmlDoc,
            context: this.props.context,
            fields: this.cardFields,
            resModel: this.props.resModel,
            resId: this.props.resId,
            readonly: this.props.readonly,
            afterButtonClicked: () => {
                this.props.reloadOnClose();
                this.props.close();
            },
            hooks: {
                onRecordSaved: this.props.reloadOnClose,
            },
        };
    }

    /**
     * Builds the "card" view arch used to render the CardPopoverCard,
     * merging the templates/fields declared inline in the `popover` prop
     * with those of an optional `card_id` view, and falling back on
     * `getDefaultPopoverBody`/`getDefaultPopoverHeader` when nothing was
     * provided.
     *
     * @returns {Promise<{xmlDoc: Element, fields: Object, displayDefaultFooter: boolean}>}
     */
    async buildCardPopover() {
        const { popover, fields, resModel, context } = this.props;
        const templates = { ...popover.templates };
        let allFields = fields;
        const fieldNames = new Set(popover.fields);

        const cardId = popover.cardId;
        if (cardId && !(BODY_ATTRIBUTE in templates)) {
            const { fields: cardFields, views } = await this.viewService.loadViews({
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
            templates[CARD_ATTRIBUTE] = this.getDefaultPopoverBody();
            if (!templates[HEADER_ATTRIBUTE]) {
                const header = this.getDefaultPopoverHeader();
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
}

function defaultPopoverHeader() {
    return parseXML(`<t t-name="${HEADER_ATTRIBUTE}"><field name="display_name"/></t>`);
}
