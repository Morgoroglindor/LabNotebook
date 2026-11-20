from django.urls import include, path
from rest_framework.routers import DefaultRouter

from . import views, views_accounts, views_extra, views_lab, views_more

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
router.register('feedback', views_extra.FeedbackViewSet, basename='feedback')

urlpatterns = [
    path('auth/me/', views.me),
    path('auth/login/', views.login_view),
    path('auth/logout/', views.logout_view),
    path('auth/password/', views_accounts.change_password),
    path('users/', views.users),
    path('resolve/', views_more.resolve_view),
    path('search/', views_more.search),
    path('upload/', views_lab.upload),
    path('week/', views_lab.week),
    path('demo/', views_extra.demo_project),
    path('status/', views_lab.status_view),
    path('datasets/<int:pk>/fit/', views_lab.fit_kinetics),
    path('', include(router.urls)),
]
