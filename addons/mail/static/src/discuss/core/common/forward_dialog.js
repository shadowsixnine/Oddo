import { AttachmentList } from "@mail/core/common/attachment_list";
import { MessageBodyContent } from "@mail/core/common/message_body_content";
import { ChannelActionDialog } from "@mail/discuss/core/common/channel_action_dialog";
import { DiscussSelectableList } from "@mail/discuss/core/common/selectable_list";
import { compareDatetime } from "@mail/utils/common/misc";

import { Component, onWillStart, props, proxy, t } from "@odoo/owl";

import { _t } from "@web/core/l10n/translation";
import { rpc } from "@web/core/network/rpc";
import { useService } from "@web/core/utils/hooks";
import { fuzzyLookup } from "@web/core/utils/search";
import { useDebounced } from "@web/core/utils/timing";

const SEARCH_LIMIT = 15;
const MAX_SELECTIONS = 5;

export function openForwardDialog(env, message) {
    env.services.dialog.add(ChannelActionDialog, {
        contentClass: "o-discuss-ChannelInvitation o-mail-ForwardDialog",
        contentComponent: ForwardDialog,
        contentProps: {
            close: () => env.services.dialog.closeAll(),
            message,
        },
        title: _t("Forward To"),
    });
}

export class ForwardDialog extends Component {
    static components = { AttachmentList, DiscussSelectableList, MessageBodyContent };
    static template = "mail.ForwardDialog";

    setup() {
        super.setup();
        this.store = useService("mail.store");
        this.notification = useService("notification");
        this.props = props({
            close: t.function([]).optional(),
            message: t.instanceOf(this.store["mail.message"].Class),
        });
        this.state = proxy({
            isSending: false,
            optionalMessage: "",
            searchStr: "",
            selectedDestinations: [],
        });
        this.debouncedSearch = useDebounced(this.fetchDestinations.bind(this), 250);
        onWillStart(() => this.fetchDestinations());
    }

    get searchLimit() {
        return SEARCH_LIMIT;
    }

    get maxSelections() {
        return MAX_SELECTIONS;
    }

    get search() {
        return {
            inputId: "o-mail-ForwardDialog-search",
            onInput: (value) => this.onSearchInput(value),
            placeholder: _t("Search conversations"),
            value: this.state.searchStr,
        };
    }

    get showingResultNarrowText() {
        return _t(
            "Showing the first %(search_limit)s results. Narrow your search to see more choices.",
            { search_limit: SEARCH_LIMIT }
        );
    }

    get selectableItems() {
        const term = this.state.searchStr.trim();
        const termLower = term.toLowerCase();
        const channels = Object.values(this.store["discuss.channel"].records)
            .filter(
                (channel) =>
                    channel?.self_member_id &&
                    !channel.eq(this.props.message.channel_id) &&
                    this.isDestinationAllowed(channel) &&
                    (!termLower || channel.displayName?.toLowerCase().includes(termLower))
            )
            .sort((a, b) => compareDatetime(b.lastInterestDt, a.lastInterestDt) || b.id - a.id);
        const partners = Object.values(this.store["res.partner"].records).filter(
            (partner) =>
                partner?.id &&
                partner.notEq(this.store.self_user?.partner_id) &&
                partner.searchChat() === undefined
        );
        const matchedPartners = term
            ? fuzzyLookup(term, partners, (partner) => partner.displayName)
            : partners;
        const items = [];
        for (const channel of channels) {
            items.push({
                key: `channel-${channel.id}`,
                label: channel.displayName,
                avatarRecord: channel,
                type: "channel",
                record: channel,
            });
            if (items.length >= SEARCH_LIMIT) {
                return items;
            }
        }
        for (const partner of matchedPartners) {
            items.push({
                key: `partner-${partner.id}`,
                label: partner.displayName,
                avatarRecord: partner,
                type: "partner",
                record: partner,
            });
            if (items.length >= SEARCH_LIMIT) {
                break;
            }
        }
        return items;
    }

    isDestinationAllowed(channel) {
        return true;
    }

    async fetchDestinations() {
        await this.store.searchConversations(this.state.searchStr.trim());
    }

    onSearchInput(value) {
        this.state.searchStr = value;
        this.debouncedSearch();
    }

    onToggle(item) {
        const index = this.state.selectedDestinations.findIndex((d) => d.key === item.key);
        if (index === -1) {
            this.state.selectedDestinations.push(item);
        } else {
            this.state.selectedDestinations.splice(index, 1);
        }
    }

    async resolveTargetChannelIds() {
        const channelIds = [];
        for (const destination of this.state.selectedDestinations) {
            if (destination.type === "channel") {
                channelIds.push(destination.record.id);
            } else {
                const chat = await this.store.joinChat(destination.record.id);
                if (chat) {
                    channelIds.push(chat.id);
                }
            }
        }
        return channelIds;
    }

    async onClickSend() {
        if (!this.state.selectedDestinations.length || this.state.isSending) {
            return;
        }
        this.state.isSending = true;
        try {
            const targetChannelIds = await this.resolveTargetChannelIds();
            const optionalMsgBody = this.state.optionalMessage.trim() || false;
            await rpc("/mail/message/forward", {
                forwarded_from_id: this.props.message.id,
                target_channels_ids: targetChannelIds,
                optional_msg_body: optionalMsgBody,
                optional_msg_has_link: optionalMsgBody && /https?:\/\//i.test(optionalMsgBody),
                source_msg_has_link: this.props.message.hasLink,
            });
            this.props.close?.();
            const sourceChannelId = this.props.message.channel_id?.id;
            const newDestinations = targetChannelIds.filter((id) => id !== sourceChannelId);
            if (newDestinations.length === 1) {
                this.store["discuss.channel"].get(newDestinations[0])?.open({ focus: true });
            } else {
                this.notification.add(_t("Message forwarded"), { type: "success" });
            }
        } finally {
            this.state.isSending = false;
        }
    }
}
