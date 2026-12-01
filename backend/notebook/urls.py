from django.urls import include, path
from rest_framework.routers import DefaultRouter

from . import security, views, views_accounts, views_people, views_bench, views_extra, views_knowledge, views_lab, views_more, views_ops, views_science, views_structures, views_types

router = DefaultRouter()
router.register('projects', views.ProjectViewSet, basename='project')
router.register('experiments', views.ExperimentViewSet, basename='experiment')
router.register('samples', views.SampleViewSet, basename='sample')
router.register('datasets', views.DatasetViewSet, basename='dataset')
router.register('attachments', views.AttachmentViewSet, basename='attachment')
router.register('templates', views_more.TemplateViewSet, basename='template')
router.register('notifications', views_more.NotificationViewSet, basename='notification')
router.register('keys', views_lab.KeyViewSet, basename='key')
router.register('compounds', views_lab.CompoundViewSet, basename='compound')
router.register('calibrations', views_lab.CalibrationViewSet, basename='calibration')
router.register('accounts', views_accounts.AccountViewSet, basename='account')
router.register('groups', views_accounts.GroupViewSet, basename='group')
router.register('feedback', views_extra.FeedbackViewSet, basename='feedback')
router.register('references', views_science.ReferenceViewSet, basename='reference')
router.register('screens', views_science.ScreenViewSet, basename='screen')
router.register('lc-methods', views_bench.LCMethodViewSet, basename='lc-method')
router.register('plate-layouts', views_bench.PlateLayoutViewSet, basename='plate-layout')
router.register('plan', views_bench.PlanCardViewSet, basename='plan')
router.register('knowledge', views_knowledge.KnowledgeViewSet, basename='knowledge')
router.register('types', views_types.ExperimentTypeViewSet, basename='types')
router.register('results', views_types.ResultRowViewSet, basename='results')

urlpatterns = [
    path('auth/me/', views.me),
    path('auth/login/', security.login_view),
    path('auth/two-factor/', security.two_factor),
    path('auth/logout/', views.logout_view),
    path('auth/password/', views_accounts.change_password),
    path('users/', views.users),
    path('resolve/', views_more.resolve_view),
    path('search/', views_more.search),
    path('upload/', views_lab.upload),
    path('week/', views_lab.week),
    path('demo/', views_extra.demo_project),
    path('supervision/', views_people.supervision),
    path('status/', views_lab.status_view),
    path('datasets/<int:pk>/fit/', views_lab.fit_kinetics),
    path('datasets/<int:pk>/similar/', views_science.similar),
    path('si/', views_bench.si_export),
    path('thesis/', views_bench.thesis_export),
    path('knowledge/procedures/', views_knowledge.procedures),
    path('knowledge/<int:pk>/start/', views_knowledge.start_entry),
    path('knowledge/related/', views_knowledge.related),
    path('knowledge/ask/', views_knowledge.ask),
    path('knowledge/settings/', views_knowledge.settings_view),
    path('knowledge/structures/', views_structures.structures),
    path('knowledge/structures/pubchem/', views_structures.lookup_pubchem),
    path('knowledge/structures/figures/<int:pk>/', views_structures.read_figures),
    path('knowledge/structures/<int:pk>/accept/', views_structures.accept),
    path('knowledge/structures/<int:pk>/', views_structures.forget),
    path('lab-reactions/', views_bench.lab_reactions),
    path('samples/<int:pk>/family/', views_bench.sample_family),
    path('errors/', views_ops.errors),
    path('errors/<int:pk>/fixed/', views_ops.error_fixed),
    path('usage/', views_ops.usage),
    path('integrity/', views_ops.integrity),
    path('calendar/', views_ops.calendar),
    path('experiments/<int:pk>/share/', views_ops.share),
    path('experiments/<int:pk>/shares/', views_ops.shares),
    path('shares/<int:pk>/revoke/', views_ops.revoke_share),
    path('shared/<str:token>/', views_ops.shared),
    path('shared/<str:token>/files/<int:attachment>/', views_ops.shared_file),
    path('', include(router.urls)),
]
