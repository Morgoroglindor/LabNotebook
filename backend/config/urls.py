from django.contrib import admin
from django.urls import include, path

admin.site.site_header = 'Lab notebook administration'
admin.site.site_title = 'Lab notebook'

urlpatterns = [
    path('admin/', admin.site.urls),
    path('api/', include('notebook.urls')),
]
# Uploaded files are only served through /api/datasets/<id>/download/ (which checks the project), never as /media/.