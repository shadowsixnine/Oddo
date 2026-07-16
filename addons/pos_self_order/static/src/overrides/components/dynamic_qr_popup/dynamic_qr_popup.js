import { Dialog } from "@web/core/dialog/dialog";
import { Component, props, t } from "@odoo/owl";
import { usePos } from "@point_of_sale/app/hooks/pos_hook";

export class DynamicQrPopup extends Component {
    static template = "pos_self_order.DynamicQrPopup";
    static components = { Dialog };
    props = props({
        qrCode: t.string(),
        url: t.string(),
        order: t.object(),
        close: t.function().optional(),
    });

    setup() {
        this.pos = usePos();
    }

    async printQrCode() {
        const order = this.props.order;
        const iframe = await this.pos.ticketPrinter.generateIframe(
            "pos_self_order.DynamicQrReceipt",
            {
                order: order.raw,
                config: this.pos.config.raw,
                company: this.pos.company.raw,
                qrCode: this.props.qrCode,
                self_order_url: this.props.url,
                image: {
                    logo: this.pos.config.receiptLogoUrl,
                },
                extra_data: {
                    cashier_name: order.getCashierName(),
                    formated_date_order: order.formatDateOrTime("date_order", "datetime"),
                    table_name: order.table_id?.getName(),
                },
            }
        );
        await this.pos.ticketPrinter.printWithFallback({ iframe });
    }
}
