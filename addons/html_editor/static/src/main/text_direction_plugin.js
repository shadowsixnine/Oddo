import { _t } from "@web/core/l10n/translation";
import { Plugin } from "../plugin";
import { closestBlock } from "../utils/blocks";
import { closestElement } from "../utils/dom_traversal";
import { isContentEditable, isDirectionSwitched } from "@html_editor/utils/dom_info";

export class TextDirectionPlugin extends Plugin {
    static id = "textDirection";
    static dependencies = ["selection", "history", "split"];
    resources = {
        user_commands: [
            {
                id: "switchDirection",
                title: _t("Switch direction"),
                description: _t("Switch the text's direction"),
                icon: "fa-exchange",
                run: this.switchDirection.bind(this),
            },
        ],
        powerbox_items: [
            {
                categoryId: "format",
                commandId: "switchDirection",
            },
        ],
    };

    setup() {
        if (this.config.direction) {
            this.editable.setAttribute("dir", this.config.direction);
        }
        this.direction = this.config.direction || "ltr";
    }

    switchDirection() {
        const targetedNodes = this.dependencies.selection
            .getTargetedNodes()
            .filter(isContentEditable);
        const blocks = new Set(
<<<<<<< 378f8b94df2073fe638b060d9214965b2ee15351
            targetedTextNodes.map(
                (textNode) =>
                    closestElement(textNode, "ul,ol") ||
                    closestElement(textNode, "[data-embedded='toggleBlock']") ||
                    closestBlock(textNode)
            )
||||||| a555d72fa1b450d3a93d07ac2f1ea254b009e6fa
            targetedTextNodes.map(
                (textNode) => closestElement(textNode, "ul,ol") || closestBlock(textNode)
            )
=======
            targetedNodes.map((node) => closestElement(node, "ul,ol") || closestBlock(node))
>>>>>>> 63faae4d321e7c3c562453aae98034747452d566
        );

        if (!blocks.size) {
            return;
        }

        const shouldApplyStyle = ![...blocks].every((block) =>
            isDirectionSwitched(block, this.editable)
        );

        for (const block of blocks) {
            for (const node of block.querySelectorAll("ul,ol")) {
                blocks.add(node);
            }
        }
        for (const block of blocks) {
            if (!shouldApplyStyle) {
                block.removeAttribute("dir");
            } else {
                block.setAttribute("dir", this.direction === "ltr" ? "rtl" : "ltr");
            }
        }

        for (const element of blocks) {
            const style = getComputedStyle(element);
            if (style.direction === "ltr" && style.textAlign === "right") {
                element.style.setProperty("text-align", "left");
            } else if (style.direction === "rtl" && style.textAlign === "left") {
                element.style.setProperty("text-align", "right");
            }
        }
        this.dependencies.history.addStep();
    }
}
