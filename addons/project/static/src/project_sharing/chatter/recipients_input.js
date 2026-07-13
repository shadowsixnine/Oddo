import { RecipientsInput } from "@mail/core/web/recipients_input";
import { _t } from "@web/core/l10n/translation";
import { highlightText, odoomark } from "@web/core/utils/html";

export class ProjectSharingRecipientsInput extends RecipientsInput {
    static template = "project.ProjectSharingRecipientsInput";

    getFormattedSuggestionLabel({ parent_name, name, email }) {
        return [
            parent_name ? `${parent_name} \t --${name || ""}--` : (name || ""),
            email ? `--${email}--` : ""
        ]
            .filter(Boolean)
            .join(" \t ");
    }

    /**
     * @override
     */
    getAutoCompleteSources() {
        return [
            {
                placeholder: _t("Loading..."),
                options: async (term) => {
                    const selectedIds = new Set(
                        this.getAllMailThreadRecipients()
                            .map((r) => r.partner_id)
                    );

                    const data = await this.orm.call(
                        "project.task",
                        "get_recipient_suggestions",
                        [this.props.thread.id],
                        { search: term || "" }
                    );
                    this.store.insert(data);
                    return (data["res.partner"] || [])
                        .filter((row) => !selectedIds.has(row.id))
                        .map((row) => {
                            const formattedName = this.getFormattedSuggestionLabel(row);
                            return {
                                label: formattedName
                                    ? highlightText(
                                          term,
                                          odoomark(formattedName),
                                          "fw-bolder text-primary"
                                      )
                                    : _t("Unnamed"),
                                onSelect: () => {
                                    this.insertAdditionalRecipient({
                                        email: row.email,
                                        name: row.name,
                                        partner_id: row.id,
                                        persona: this.store["res.partner"].get(row.id),
                                    });
                                },
                            };
                        }
                    );
                },
            },
        ];
    }
}
