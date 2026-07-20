
from odoo import api, fields, models
from odoo.fields import Domain
from odoo.exceptions import ValidationError


class ResourceCalendar(models.Model):
    _inherit = 'resource.calendar'

    version_ids = fields.One2many('hr.version', 'resource_calendar_id', readonly=True, copy=False)
    employees_count = fields.Integer("Employees count", compute='_compute_employees_count')
    is_duplicate_schedule = fields.Boolean(compute='_compute_is_duplicate_schedule')

    @api.constrains('company_id')
    def _check_company_id(self):
        for res_calendar in self:
            if res_calendar.company_id:
                if any(res_calendar.company_id not in version.company_id.parent_ids for version in res_calendar.version_ids):
                    raise ValidationError(self.env._("The working schedule '%s' is linked to version(s) not compatible with its new company.") % res_calendar.name)

    @api.model
    def create_calendar_copy_with_updates(self, calendar_id, vals):
        """
        Create a copy of the calendar and parse the provided changes (vals).

        Then apply the modifications to the copied calendar, ensuring that
        `attendance_ids` are correctly remapped to the new calendar's attendance records.
        """
        calendar = self.browse(calendar_id).exists()
        if not calendar:
            return False

        new_calendar = calendar.copy({
            'name': self.env._("%s (Individual)") % calendar.name
        })

        commands = []
        attendance_changes = vals.get('attendance_ids', [])
        if attendance_changes:
            for command in attendance_changes:
                if len(command) >= 3:
                    cmd_type = command[0]
                    old_line_id = command[1]
                    line_vals = command[2]

                    # Create a new row
                    if cmd_type == 0:
                        commands.append((0, 0, line_vals))

                    # Update an existing row
                    elif cmd_type == 1:
                        old_line = self.env['resource.calendar.attendance'].browse(old_line_id)
                        if old_line.exists():
                            match_line = new_calendar.attendance_ids.filtered(
                                lambda l: l.dayofweek == old_line.dayofweek and
                                          l.duration_hours == old_line.duration_hours and
                                          l.hour_from == old_line.hour_from and
                                          l.hour_to == old_line.hour_to
                            )
                            if match_line:
                                commands.append((1, match_line[0].id, line_vals))

                    # Delete a row
                    elif cmd_type == 2:
                        old_line = self.env['resource.calendar.attendance'].browse(old_line_id)
                        if old_line.exists():
                            match_line = new_calendar.attendance_ids.filtered(
                                lambda l: l.dayofweek == old_line.dayofweek and
                                          l.duration_hours == old_line.duration_hours and
                                          l.hour_from == old_line.hour_from and
                                          l.hour_to == old_line.hour_to
                            )
                            if match_line:
                                commands.append((2, match_line[0].id, False))
            vals['attendance_ids'] = commands

        if vals:
            new_calendar.write(vals)
        return new_calendar.id

    def transfer_leaves_to(self, other_calendar, resources=None, from_date=None):
        """
            Transfer some resource.calendar.leaves from 'self' to another calendar 'other_calendar'.
            Transfered leaves linked to `resources` (or all if `resources` is None) and starting
            after 'from_date' (or today if None).
        """
        from_date = from_date or fields.Datetime.now().replace(hour=0, minute=0, second=0, microsecond=0)
        domain = [
            ('calendar_id', 'in', self.ids),
            ('date_from', '>=', from_date),
        ]
        domain = Domain.AND([domain, [('resource_id', 'in', resources.ids)]]) if resources else domain

        self.env['resource.calendar.leaves'].search(domain).write({
            'calendar_id': other_calendar.id,
        })

    @api.depends('company_id')
    def _compute_employees_count(self):
        employees_per_calendar = dict(self.env['hr.employee']._read_group(
            domain=[
                ('company_id', 'in', self.mapped('company_id').ids),
                ('resource_calendar_id', 'in', self.ids)
            ],
            groupby=['resource_calendar_id'],
            aggregates=['__count']))
        for calendar in self:
            calendar.employees_count = employees_per_calendar.get(calendar, 0)

    @api.depends('hours_per_week')
    def _compute_is_duplicate_schedule(self):
        self.ensure_one()

        if not self.id or not self.hours_per_week:
            self.is_duplicate_schedule = False
        else:
            duplicates_count = self.search_count([
                ('id', '!=', self.id),
                ('company_id', '=', self.company_id.id),
                ('hours_per_week', '=', self.hours_per_week)
            ])
            self.is_duplicate_schedule = duplicates_count > 0

    def action_view_duplicate_working_schedules(self):
        self.ensure_one()

        return {
            'name': self.env._('Duplicate Working Schedules'),
            'type': 'ir.actions.act_window',
            'res_model': 'resource.calendar',
            'view_mode': 'list,form',
            'domain': [
                ('id', '!=', self.id),
                ('company_id', '=', self.company_id.id),
                ('hours_per_week', '=', self.hours_per_week)
            ],
            'target': 'current',
        }
