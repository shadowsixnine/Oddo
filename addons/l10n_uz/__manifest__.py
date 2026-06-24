{
    'name': 'Uzbekistan - Accounting',
    'icon': '/account/static/description/l10n.png',
    'countries': ['uz'],
    'description': """
Uzbekistan Accounting: Chart of Account.
========================================

Uzbekistan accounting chart and localization.
  """,
    'category': 'Accounting/Localizations/Account Charts',
    'depends': [
        'account',
        'base_vat',
    ],
    'demo': [
        'demo/demo_company.xml'
    ],
    'data': [
        'data/account.account.tag.csv',
<<<<<<< d4a7d78909bb49d8b259d201d5e6f57413a7af96
||||||| 4f071f910dafdf5260cc9081d853591bc7d2a3d6
        'views/res_company_views.xml',
        'views/res_partner_views.xml',
=======
        'views/res_company_views.xml',
        'views/res_partner_views.xml',
        'views/report_invoice.xml',
>>>>>>> a0b12e4efa354bc5fcaae12b4ef09d95f5d80441
    ],
    'author': 'Odoo S.A.',
    'license': 'LGPL-3',
}
