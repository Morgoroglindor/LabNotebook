from django.urls import include, path
from rest_framework.routers import DefaultRouter

from . import views, views_more

router = DefaultRouter()
router.register('projects', views.ProjectViewSet, basename='project')
router.register('experiments', views.ExperimentViewSet, basename='experiment')
router.register('samples', views.SampleViewSet, basename='sample')
router.register('datasets', views.DatasetViewSet, basename='dataset')
router.register('attachments', views.AttachmentViewSet, basename='attachment')
router.register('templates', views_more.TemplateViewSet, basename='template')
router.register('notifications', views_more.NotificationViewSet, basename='notification')

urlpatterns = [
    path('auth/me/', views.me),
    path('auth/login/', views.login_view),
    path('auth/logout/', views.logout_view),
    path('users/', views.users),
    path('resolve/', views_more.resolve_view),
    path('search/', views_more.search),
    path('', include(router.urls)),
]
